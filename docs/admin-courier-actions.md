# Courier actions in Shopify Admin

Four UI extensions (one target each) add native actions on order details and selected orders (up to 50). No packing-slip action and no manual tracking refresh are included.

## Voucher actions

`admin-courier` (single order) and `admin-courier-bulk` (selected orders) open a native modal for creation, cancellation, replacement and additional vouchers. Geniki customer return coupons are available for one order, using the existing return-coupon service; this does not create Shopify returns or refunds.

Bulk orders start collapsed, with a shipping/voucher summary and an explicit Show details control. A single order starts expanded. The batch pickup calendar is collapsed until Change pickup date is selected. Multiple vouchers or fulfillments require an explicit choice before cancellation, replacement or additional-voucher submission.

The preview reads the existing courier rules and employee records. Employee selection is required for new shipments. Per-order controls cover courier, parcels, weight, COD and pickup date, with a common batch pickup date and employee. Store pickup orders are excluded initially and require an explicit inclusion. Orders reserved by Packing Station cannot be changed through these actions.

Select the exact existing voucher for cancellation/replacement, and the active Shopify fulfillment for an additional voucher. Replacement and additional requests delegate to `issueOrderVoucher`, retaining its operation UUID, reconciliation states and tracking-only updates. Additional vouchers leave previous vouchers active and do not fulfill products again. New shipments delegate to `issue`, sharing its reservation and duplicate-voucher guards with Packing Station.

Each selected order is submitted separately. One error does not abort later orders. Results stay visible. Review/retry selects unsuccessful orders only and retains their UUIDs. Ambiguous carrier requests remain subject to the existing reconciliation guards; retrying never automatically creates a fresh operation UUID.

## Print the voucher just created

Successful create, replacement, additional-voucher and Geniki-return results show an Open / print button. It links to an authenticated app preview for the exact saved shipment IDs; successful results remain included after retrying unsuccessful orders. The preview reuses the read-only voucher PDF service and the existing print component, including a manual print button if the browser blocks automatic printing. Cancellation results do not offer a print link.

## Reprint vouchers

`admin-courier-print` (single order) and `admin-courier-print-bulk` (selected orders) appear in the Print menu for individual orders and bulk selections. It allows explicitly choosing one or more existing vouchers, including return coupons, up to 50 records per preview. All parcel pages for each record are merged into one PDF. This authenticated, non-cached read route never issues vouchers or changes fulfillment.

## App management

Courier rules, employees/PIN management, dashboards, pickup lists, handover, history and tracking remain in the app. Existing operational pages remain accessible during rollout, including voucher tracking recovery. Retire duplicated entry points only after testing the new extension release in Shopify Admin.

## Deployment and acceptance

The backend deploys through the existing Render main-branch integration. The extension requires a separate Shopify app release; deploying the backend does not activate Admin menus.

1. In an authenticated Shopify CLI session for this app, install the workspace dependencies (`npm ci`).
2. Run `shopify app dev --json` against the development store. Check both action targets and both Print targets.
3. Test mixed ACS/Geniki selection, paid/COD orders, per-order date overrides, store pickup confirmation and Packing Station reservation rejection.
4. Check replacement refusal, additional-voucher tracking append, error isolation, retry identity and reprinting multiple parcels without issuance.
5. Release with `shopify app deploy`. Commit the extension UIDs written by Shopify CLI for stable future releases.
6. Confirm the actions appear on the production orders list and order page; test physical printing from the native print preview.

CLI scaffolding was attempted but required Shopify account authentication. Config validation, production backend build, extension bundles, TypeScript checks and service regression tests run locally; the Shopify development-store preview and physical printer checks require the authenticated release session.
