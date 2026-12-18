import {redirect} from "react-router";
import {authenticate} from "../shopify.server";
export async function loader({request}){
  await authenticate.admin(request);
  return redirect("/app?view=daily");
}
export async function action({request}){
  await authenticate.admin(request);
  return Response.json({error:"Use the packing tablet."},{status:410});
}
