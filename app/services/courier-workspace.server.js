import {priorLabel,matchesChoice} from "./reopened-order";
import {collectionAmount} from "./order-cod";
import { randomUUID } from "node:crypto";
import db from "../db.server";
import {
  adminGraphql,
  createOrReuseAcsLabel,
  todayYMD,
} from "./acs-create-label.server";
import { genikiLive, genikiSandbox, genikiParcelNumbers, isCourierTestShop,genikiJobFromLookup } from "./geniki.server";
import {isPosOrder, orderIdentity} from "./order-display";
import {withOrderContacts} from "./shopify-order-details.server";

export const defaults = { GR: "ACS", CY: "Geniki", BG: "Geniki" };
export async function rulesFor(shop) {
  const rules = await db.courierRule.findMany({ where: { shop } });
  return {
    ...defaults,
    ...Object.fromEntries(rules.map((r) => [r.country, r.carrier])),
  };
}

import {WAIT} from "./packing-fulfillment.server";
export async function issue(admin, shop, orderId, carrier, weight, options = {}) {
  if (!["ACS", "Geniki"].includes(carrier)) throw new Error("Choose a courier");
  const reservation=await db.packingStationPending.findUnique({where:{shop_orderId:{shop,orderId}},select:{id:true,state:true}});
  if(reservation&&(reservation.id!==options.packingSessionId||reservation.state!=="issuing"))throw new Error("Order assigned to Packing Station. Complete or release it there first.");
  if(options.packingSessionId&&!reservation)throw new Error("Packing reservation expired. Reload.");
  const { data } = await withOrderContacts(
    admin,
    fields=>`query($id:ID!){order(id:$id){
    id name sourceName test cancelledAt displayFulfillmentStatus tags displayFinancialStatus paymentGatewayNames
    totalOutstandingSet{shopMoney{amount currencyCode}}
    ${fields}
    acs:metafield(namespace:"acs",key:"voucher_number"){value}
    fulfillments(first:100){id trackingInfo{number}}
    fulfillmentOrders(first:50){pageInfo{hasNextPage} nodes{id status assignedLocation{location{id}}
      lineItems(first:250){pageInfo{hasNextPage} nodes{id remainingQuantity}}}}
  }}`,
    { id: orderId },
  );
  const order = data.order;
  if (isPosOrder(order)) throw new Error("Point of Sale orders are excluded from courier preparation.");
  if (!order || order.cancelledAt || !order.shippingAddress)
    throw new Error("Order cannot be shipped");
  if (order.displayFulfillmentStatus === "FULFILLED") throw new Error("This order is fulfilled. Use the dedicated replacement voucher action.");
  const address = order.shippingAddress;
  const testShipment = order.test || isCourierTestShop(shop);
  const environment = testShipment ? "test" : "live";
  const unique = { shop_orderId_environment: { shop, orderId, environment } };
  let row = await db.courierShipment.findUnique({ where: unique });
  const choice=options.voucherChoice;
  const previous=choice?row:null;
  if(choice){
    if(!options.defer||!options.packingSessionId||!matchesChoice(choice,priorLabel(order,row)))throw new Error("Voucher changed. Refresh.");
    row=null;
  }
  if (row?.status === "Superseded") {
    const current = await db.courierShipment.findFirst({where:{shop,sourceOrderId:orderId,environment,carrier:"Geniki",fulfillmentId:{not:null},status:{not:"Superseded"}},orderBy:{createdAt:"desc"}});
    if (!current) throw new Error("Review voucher history in Daily Labels.");
    row=current;
  }
  if (row && row.status !== "Cancelled" && row.carrier !== carrier)
    throw new Error("Order already assigned to " + row.carrier);
  if (carrier === "Geniki" && order.acs?.value && !previous)
    throw new Error("An ACS voucher already exists");
  if (testShipment && carrier === "ACS")
    throw new Error("ACS is configured for real shipments");
  const cancelledVoucher = row?.status === "Cancelled" ? row : !previous && !row && order.acs?.value
    ? await db.courierShipment.findFirst({where:{shop,environment,sourceOrderId:orderId,status:"Cancelled",voucher:order.acs.value}}) : null;
  if (cancelledVoucher) {
    if (order.acs?.value && order.acs.value !== cancelledVoucher.voucher)
      throw new Error("A different ACS voucher is attached to this order. Review Daily Labels before reissuing.");
    const active = await db.courierShipment.findFirst({where:{shop,environment,
      OR:[{orderId},{sourceOrderId:orderId}],voucher:{not:null},status:{notIn:["Cancelled","Superseded"]}}});
    if (active) throw new Error("An active voucher already exists for this order. Review Daily Labels before reissuing.");
    // Keep the cancelled shipment intact for history, freeing the unique order
    // slot for a fresh request. The conditional update claims this transition.
    if (row) {
    const archived = await db.courierShipment.updateMany({
      where:{id:row.id,shop,orderId,environment,status:"Cancelled"},
      data:{orderId:"cancelled:"+row.id,sourceOrderId:orderId},
    });
    if (!archived.count) throw new Error("This shipment changed. Reload the order before preparing it again.");
    row = null;
    }
  }
  const deferred=Boolean(options.packingSessionId&&options.defer);
  if(deferred&&row)throw new Error("Review existing shipment first.");
  if (row?.voucher && (carrier === "ACS" || row.fulfillmentId)) return row;
  const api = testShipment ? genikiSandbox : genikiLive;
  let key;
  if (carrier === "Geniki" && choice?.mode!=="reuse") key = await api.authenticate();
  const groups = order.fulfillmentOrders.nodes
    .filter((g) => g.status === "OPEN" || g.status === "IN_PROGRESS")
    .map((g) => ({
      location: g.assignedLocation?.location?.id,
      fulfillmentOrderId: g.id,
      fulfillmentOrderLineItems: g.lineItems.nodes
        .filter((i) => i.remainingQuantity > 0)
        .map((i) => ({ id: i.id, quantity: i.remainingQuantity })),
    }))
    .filter((g) => g.fulfillmentOrderLineItems.length);
  if (
    !row &&
    carrier === "Geniki" &&
    (!groups.length ||
      new Set(groups.map((g) => g.location)).size !== 1 ||
      order.fulfillmentOrders.pageInfo.hasNextPage ||
      order.fulfillmentOrders.nodes.some(
        (g) => g.lineItems.pageInfo.hasNextPage,
      ))
  )
    throw new Error(
      "Review fulfillment quantities and locations before shipping",
    );
  const outstanding = Number(order.totalOutstandingSet?.shopMoney?.amount);
  const codAmount = collectionAmount(order, options.codOverride, options.codAmount);
  if (!row && carrier==="Geniki" && outstanding>0 && codAmount===0 && options.codOverride!==false)
    throw new Error("Review outstanding payment before shipping");
  const fresh = !row;
  if (!row){
    const request={
      data: {
        shop,
        orderId,
        environment,
        orderName: order.name,
        country: address.countryCodeV2,
        ...orderIdentity(order),
        recipientName:address.name,
        addressPreview:[address.address1,address.address2,address.zip,address.city].filter(Boolean).join(", "),
        carrier,
        codAmount,
        weight:carrier==="Geniki"?weight:null,
        preparedBy: !previous && order.acs?.value ? null : options.employeeName,
        pieces: !previous && order.acs?.value ? null : options.pieces || 1,
        reference: randomUUID(),
        fulfillmentPlan: groups.map(({ location, ...plan }) => plan),
        pickupDate: !previous && order.acs?.value ? null : (options.pickupDate || todayYMD()),
      },
    };
    if(previous){
      if(!groups.length||order.fulfillmentOrders.pageInfo.hasNextPage||order.fulfillmentOrders.nodes.some(g=>g.lineItems.pageInfo.hasNextPage))throw new Error("Review fulfillment groups.");
      const reuse=choice.mode==="reuse";
      if(reuse&&(carrier!==previous.carrier||Number(previous.codAmount||0)!==Number(codAmount||0)))throw new Error("Courier or COD changed. Use a new voucher.");
      row=await db.$transaction(async tx=>{
        const claim=await tx.courierShipment.updateMany({
          where:{id:previous.id,shop,orderId,environment,voucher:previous.voucher,status:previous.status,fulfillmentId:previous.fulfillmentId},
          data:reuse?{status:WAIT,fulfillmentId:null,fulfillmentPlan:request.data.fulfillmentPlan,preparedBy:options.employeeName}
                    :{orderId:"previous:"+previous.id,sourceOrderId:orderId}
        });
        if(!claim.count)throw new Error("Shipment changed. Refresh.");
        return reuse?tx.courierShipment.findUnique({where:unique}):tx.courierShipment.create(request);
      },{isolationLevel:"Serializable"});
      if(reuse)return row;
    }else row=await db.courierShipment.create(request);
  }
  async function discardRejected(){
    if(!previous)return db.courierShipment.deleteMany({where:{id:row.id,voucher:null}});
    await db.$transaction(async tx=>{
      const removed=await tx.courierShipment.deleteMany({where:{id:row.id,shop,orderId,voucher:null}});
      if(removed.count)await tx.courierShipment.update({where:{id:previous.id},data:{orderId,sourceOrderId:previous.sourceOrderId}});
    });
  }
  if (carrier === "ACS") {
    if (!fresh && !order.acs?.value)
      throw new Error("Check the earlier ACS request before retrying");
    let submitted=false;
    const r = await createOrReuseAcsLabel({
      deferPacking:deferred,
      beforeSubmit:()=>{submitted=true},
      admin,
      orderGid: orderId,
      forceNew: Boolean(cancelledVoucher||previous),
      expectedVoucher:previous?.carrier==="ACS"?previous.voucher:null,
      requestedPickupDate: options.pickupDate || todayYMD(),
      pieces: options.pieces || 1,
      codOverride: codAmount > 0,
      codAmountOverride: codAmount || null,
    }).catch(async error=>{if(fresh && (!submitted || error.voucherRejected))await discardRejected();throw error});
    return db.courierShipment.update({
      where: { id: row.id },
      data: {
        voucher: r.voucherNumber,
        labels: r.shipmentNumbers,
        status: deferred?WAIT:r.message,
      },
    });
  }
  if (!row.voucher) {
    let voucher, jobId, subVouchers;
    if (fresh) {
      const r = await api.create(key, {
        OrderId: row.reference,
        Comments: ("Order " + order.name).slice(0,40),
        Name: address.name,
        Address: [address.address1, address.address2].filter(Boolean).join(" "),
        CountryIso: address.countryCodeV2,
        City: address.city,
        Telephone: address.phone || "",
        Zip: address.zip,
        Pieces: row.pieces || 1,
        Weight: weight,
        Services: codAmount > 0 ? "ΑΜ" : "",
        CodAmount: codAmount,
        InsAmount: 0,
        ReceivedDate: (options.pickupDate || todayYMD()) + "T12:00:00",
      }).catch(async error=>{if(/^70[0-6]$/.test(error.genikiCode))await discardRejected();throw error});
      voucher = r.Voucher;
      jobId = r.JobId;
      subVouchers = r.SubVouchers?.Record;
    } else {
      const r = await api.lookup(key, row.reference);
      const job = genikiJobFromLookup(r,row.reference);
      if (!job)
        throw new Error(
          "Verify the previous request with Geniki before reissuing",
        );
      voucher = job.Voucher?.VoucherNo;
      jobId = job.Id;
      subVouchers = job.SubVouchers?.Record;
    }
    if (!voucher || !jobId) throw new Error("Missing Geniki voucher details");
    const labels = genikiParcelNumbers(voucher, subVouchers, row.pieces);
    row = await db.courierShipment.update({
      where: { id: row.id },
      data: {
        voucher,
        jobId: String(jobId),
        labels,
        status: deferred?WAIT:"Label issued",
      },
    });
  }
  if(deferred)return row;
  const match = order.fulfillments.find((f) =>
    f.trackingInfo.some((t) => t.number === row.voucher),
  );
  if (match)
    return db.courierShipment.update({
      where: { id: row.id },
      data: { fulfillmentId: match.id },
    });
  const claimed = await db.courierShipment.updateMany({
    where: { id: row.id, status: "Label issued", fulfillmentId: null },
    data: { status: "Submitting fulfillment" },
  });
  if (!claimed.count)
    throw new Error("Check Shopify fulfillment before retrying");
  const result = await adminGraphql(
    admin,
    `mutation($input:FulfillmentInput!){fulfillmentCreate(fulfillment:$input){fulfillment{id} userErrors{message}}}`,
    {
      input: {
        notifyCustomer: !testShipment,
        lineItemsByFulfillmentOrder: row.fulfillmentPlan,
        trackingInfo: {
          company: "Geniki Tachydromiki",
          numbers: row.labels || [row.voucher],
          urls: (row.labels || [row.voucher]).map(n=>"https://www.taxydromiki.com/en/track/"+encodeURIComponent(n)),
        },
      },
    },
  );
  const response = result.data.fulfillmentCreate;
  if (!response.fulfillment) {
    await db.courierShipment.update({
      where: { id: row.id },
      data: { status: "Label issued" },
    });
    throw new Error(response.userErrors.map((e) => e.message).join(", "));
  }
  return db.courierShipment.update({
    where: { id: row.id },
    data: {
      fulfillmentId: response.fulfillment.id,
      status: "Ready for pickup",
    },
  });
}

