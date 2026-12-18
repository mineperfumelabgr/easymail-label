import {authenticate} from "../shopify.server";

async function retired({request}) {
  const {cors}=await authenticate.admin(request);
  return cors(Response.json({success:false,message:"Use the packing tablet to prepare orders."},{status:410}));
}
export const loader=retired;
export const action=retired;
