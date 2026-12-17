import {authenticate} from "../shopify.server";
import {performanceData} from "../services/performance.server";
import Performance from "../components/StationPerformance";
import "../styles/packing-station.css";
export async function loader({request}){
  const {session}=await authenticate.admin(request);
  return performanceData(request,session);
}
export default Performance;
