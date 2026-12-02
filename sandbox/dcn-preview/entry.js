import { createDocChromeNavPanel } from "../../js/docChromeNavPanel.js";
const DAY = 86400000, now = Date.now();
const base = "C:/Users/Rohan Waghray/Organized/Medical School/Course Materials/Micro/Exam 4/";
const chNames = ["Oral Normal Flora and the Caries to Periodontal Disease Spectrum","Deep Oral Space Infections — Actinomycosis and Ludwig's Angina","Oral Candidiasis (Thrush) and Dental Stomatitis","Oral Herpesviruses — Latency and Age-Dependent Manifestations","Mumps","Herpangina vs Hand-Foot-Mouth Disease (Enteroviruses)","Conjunctivitis — Bacterial vs Viral, by Age and Mechanism","Ophthalmia Neonatorum — Gonococcal, Chlamydial, and Herpetic","Trachoma and Chlamydial Inclusion Conjunctivitis","Blepharitis, Dacryocystitis, and Their Complications","Keratitis — Bacterial, Viral, and the Emergency Framework","Uveitis — Anterior vs Posterior, Infectious vs Autoimmune Causes"];
const tagsFor = (i) => i < 5 ? ["oral","micro"] : i < 10 ? ["eye","micro"] : ["respiratory","micro"];
const files = [
  {name:"Exam 4 Study Journey.md",rel:"x/Exam 4 Study Journey.md",path:base+"Exam 4 Study Journey.md",mtime:now-3600000,tags:["micro","exam-4","index"]},
  ...chNames.map((n,i)=>({name:n+".md",rel:"x/"+n+".md",path:base+n+".md",mtime:now-(i+1)*DAY*1.3,tags:tagsFor(i)})),
  {name:"Exam 4 Practice Questions.pdf",rel:"x/q.pdf",path:base+"Exam 4 Practice Questions.pdf",mtime:now-9*DAY,tags:[]},
  {name:"L41 - Oral Infections.pdf",rel:"x/l41.pdf",path:base+"L41 - Oral Infections.pdf",mtime:now-20*DAY,tags:[]},
];
const trail = [{name:"Organized",rel:""},{name:"Medical School",rel:"Medical School"},{name:"Course Materials",rel:"Medical School/Course Materials"},{name:"Micro",rel:"Medical School/Course Materials/Micro"},{name:"Exam 4",rel:"Medical School/Course Materials/Micro/Exam 4"}];
const cur = base+chNames[1]+".md";
const snap = () => ({
  surface:"note", shownId:"t4",
  openTabs:["Exam 7 Practice Questions.md","Enteric adenoviruses.md","Exam 7 Study Journey.md","Exam 4 Study Journey.md"].map((n,i)=>({id:"t"+(i+1),name:n,kind:"note",sourcePath:"C:/v/"+n,active:i===3,dirty:i===1,pinned:i===2})),
  recents: ["Norovirus — outbreak virus with 10-virion dose and vomiting.md","Rotavirus — the dsRNA virus behind severe infant diarrhea.md","Enterobius vermicularis — pinworm.md","EPEC — pedestal formation and brush-border destruction.md","Giardia lamblia — the small-intestine parasite that causes greasy diarrhea.md","Epidemiology Core Vocabulary and Herd Immunity Thresholds.md"].map((n,i)=>({pdfName:n,sourcePath:"C:/v/"+n,docId:"d"+i,fingerprint:"f"+i,lastOpenedAt:new Date(now-(i*0.7+0.1)*DAY).toISOString()})),
  noteCurrentPath:cur,
  binder:{indexPath:base+"Exam 4 Study Journey.md",indexName:"Exam 4 Study Journey",chapters:chNames.map(n=>({path:base+n+".md",name:n+".md"}))},
  browse:{rootId:"r",trail,files,dirs:[],current:{name:chNames[1]+".md",path:cur,tags:["oral","micro"],headings:[
    {level:1,text:chNames[1]},{level:2,text:"Why it matters"},{level:2,text:"Actinomycosis — the sulfur-granule infection"},{level:3,text:"Presentation"},{level:3,text:"Diagnosis and treatment"},{level:2,text:"Ludwig's angina — the airway emergency"},{level:3,text:"Spaces involved"},{level:3,text:"Management"},{level:2,text:"Compare and contrast"}]},tagsByPath:{}},
  continueTarget:null,
});
const folders = {
  "Medical School/Course Materials/Micro":{trail:trail.slice(0,4),dirs:["Exam 1","Exam 2","Exam 3","Exam 4","Exam 5"].map(n=>({name:n,rel:"Medical School/Course Materials/Micro/"+n})),files:[{name:"Micro Syllabus.pdf",rel:"s",path:"C:/v/Micro Syllabus.pdf",mtime:now-60*DAY,tags:[]}]},
};
const panel = createDocChromeNavPanel({
  mount: document.getElementById("docChromeNavHost"),
  trigger: document.getElementById("docChromeNavTrigger"),
  getSnapshot: snap,
  getFolder:(rel)=>folders[rel]|| (rel===trail[4].rel?{trail,files,dirs:[]}:{trail:trail.slice(0,trail.findIndex(t=>t.rel===rel)+1),files:[],dirs:[]}),
  getTrail:()=>({rootId:"r",trail}),
  searchAll:async(q)=>{
    const all=[...files.map(f=>({type:"file",name:f.name,label:f.name.replace(/\.(md|pdf)$/,""),sub:"Organized / Medical School / Micro / Exam 4",rootId:"r",rel:f.rel,isNote:f.name.endsWith(".md"),isPdf:f.name.endsWith(".pdf"),path:f.path})),
      {type:"folder",name:"Exam 7",label:"Exam 7",sub:"Organized / Medical School / Micro · 14 notes",rootId:"r",rel:"Medical School/Course Materials/Micro/Exam 7"},
      {type:"file",name:"Mumps Case Review.md",label:"Mumps Case Review",sub:"Organized / Peds / Cases",rootId:"r",rel:"Peds/Cases/Mumps.md",isNote:true,path:"C:/v/Peds/Cases/Mumps.md"}];
    return all.filter(r=>r.name.toLowerCase().includes(q.toLowerCase())).slice(0,12);
  },
  searchInside:async(q)=>[{type:"hit",name:"Exam 4 Study Journey.md",label:"Exam 4 Study Journey",sub:"Organized / Medical School / Micro / Exam 4",rootId:"r",rel:"x",isNote:true,page:42,more:2,path:base+"Exam 4 Study Journey.md",segments:[{text:"…parotitis from ",hit:false},{text:q,hit:true},{text:" virus with orchitis in post-pubertal males…",hit:false}]}],
  onAction:(a)=>{console.log("action",JSON.stringify(a)); window.__last=a; (window.__log=window.__log||[]).push(a);},
  paintTabPreview:(el)=>{el.textContent="MD"},
});
window.__panel = panel;
