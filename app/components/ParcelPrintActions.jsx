export default function ParcelPrintActions({attempted,el,disabled,send,retryQR}){
  return <div className="ps-parcel-prints">
    {attempted&&<>
      <button type="button" className="ps-secondary" disabled={disabled} onClick={()=>send("reprint")}>{el?"Επανεκτύπωση μόνο ετικέτας courier":"Reprint courier label only"}</button>
      <button type="button" className="ps-secondary" disabled={disabled} onClick={retryQR}>{el?"Επανεκτύπωση μόνο QR":"Reprint QR only"}</button>
    </>}
    <button type="button" disabled={disabled} onClick={()=>send("combined")}>
      {attempted?(el?"Επανεκτύπωση και των δύο":"Reprint both"):(el?"Εκτύπωση ετικέτας courier και QR":"Print shipping label & QR code")}
    </button>
  </div>;
}
