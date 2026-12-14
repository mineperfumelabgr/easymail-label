// Optional illustrated instructions for the main perfume collection.
const step=(id,title,description)=>({id,title,description,image:"/packing-guide/"+id+".webp"});
const closing=[
  step("close","Close the box","Close the black box carefully, keeping the contents neatly inside."),
  step("label","Apply the product label","Center the correct label across the lid and front edge. Check the fragrance name and bottle size.")
];
export const packingGuides={
  small:{title:"20 ml packaging",steps:[
    step("20-1","Place the perfume","Arrange the black tissue paper and place the 20 ml bottle on top."),
    step("20-2","Add the Buon Profumo card","Place the kraft card with the black MINE wax seal over the perfume."),
    ...closing
  ]},
  large:{title:"50 / 100 ml packaging",steps:[
    step("large-1","Fit the perfume in the kraft base","Assemble the kraft insert and fit the correct bottle securely inside."),
    step("large-2","Wrap with kraft paper","Fold the paper around the entire insert to create a neat parcel."),
    step("large-3","Tie the twine","Wrap natural twine around the parcel and tie a neat bow."),
    step("large-4","Apply the wax seal","Pour black sealing wax over the twine at the front fold, press the MINE stamp and allow it to cool."),
    step("large-5","Place in the black box","Set the finished kraft parcel inside the black perfume box."),
    step("large-6","Add the Buon Profumo photo","Write Buon Profumo! on the photo card and place it on top of the parcel."),
    ...closing
  ]}
};
export function packagingGuideKey(line){
  if(line?.mainCollection!==true||line?.lastPieces!==false)return null;
  if(!["EAU DE PARFUM","EXTRAIT DE PARFUM"].includes(String(line.productType||"").trim().toUpperCase()))return null;
  const size=String(line.variantTitle||"").trim().match(/^(20|50|100)\s*ml$/i)?.[1];
  return size==="20"?"small":size==="50"||size==="100"?"large":null;
}
