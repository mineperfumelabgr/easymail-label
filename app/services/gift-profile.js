const key = value => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/\d+\s*ML\b/g,"").replace(/[^A-Z0-9]/g,"");
const families = ["ανατολίτικα και ξυλώδη","αρμονικές και ντελικάτες","φρέσκα και διαπεραστικά","γλυκά και ζεστά"];
const sets = {
 SAMPLESETFRESHVIBRANT:"Dark Mahore|Alleria|Goodmorning Sir|Brise d'Agadir|Woodfine|Martinique|Mr Vetiver|Montego Bay|Sig Pepper|Eternal Cologne",
 SAMPLESETSWEETWARM:"Vaniglia & Mou|Philosophigue|Narghile|Ambre Cafe|Vanilla Smoke|Shamrock|Oud of Roses|Carme|Milk Rhum|Deep Rose",
 SAMPLESETORIENTALWOODY:"St Incense|Sahel|Corium|Vesevo|Arche|Absolute Santal|Patchouli|Oud|Fresiorientale|Amberstone",
 SAMPLESETBESTSELLERS:"Vesevo|Patchouli|Oud|St Incense|Ambre Cafe|Carme|Shamrock|Milk Rhum|Arche|Ember Crash",
 BUNDLE4X2MLOUD:"Oud Nepal|Oud Animalis|Oud Fume|Oh My Oud"
};
export function profile(catalog,current,history,gifts){
 const family=p=>p.tags.map(t=>t.toLowerCase()).find(t=>families.includes(t));
 const byName=new Map(catalog.map(p=>[key(p.title),p]));
 const seen=new Set(gifts.map(key)),score=new Map();
 for(const [index,order] of [current,...history].entries()){
   for(const name of order){
     const id=key(name);
     seen.add(id);
     const set=sets[id];
     if(set)for(const item of set.split("|"))seen.add(key(item));
     const group=family(byName.get(id)||{tags:[]});
     if(group)score.set(group,(score.get(group)||0)+6-index);
   }
 }
 const options=catalog.filter(p=>["EAU DE PARFUM","EXTRAIT DE PARFUM"].includes(p.productType)&&!p.tags.includes("last pieces")&&!seen.has(key(p.title)))
   .sort((a,b)=>(score.get(family(b))||0)-(score.get(family(a))||0)||Number(b.tags.includes("best seller"))-Number(a.tags.includes("best seller"))||a.title.localeCompare(b.title))
   .map(p=>p.title);
 return {options,history,gifts:[...new Set(gifts)]};
}
export function selectedGifts(form,count,extras=false){
 const raw=form.get("giftNames");
 if(!raw)return [];
 const names=JSON.parse(String(raw));
 if(!Array.isArray(names)||(extras?names.length<count:names.length!==count)||names.some(n=>typeof n!=="string"||!key(n)||n.length>90)||new Set(names.map(key)).size!==names.length)throw Error("Check sample names.");
 return names.map(n=>n.trim());
}


// The packing checklist supplies the minimum. Every additional gift needs a distinct name.
export function packedGifts(form,minimum){
 const names=selectedGifts(form,minimum,true);
 if(names.length<minimum)throw Error("Check sample names.");
 return names;
}
