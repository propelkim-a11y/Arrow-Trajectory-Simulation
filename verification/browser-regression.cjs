const {chromium}=require('playwright'); const assert=require('assert');const fs=require('fs');
const report={checks:[],errors:[],maxAnchorError:0};
function check(name,data){report.checks.push({name,...data});console.log(name,JSON.stringify(data));}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1100,height:850},deviceScaleFactor:2});
 page.on('pageerror',e=>report.errors.push(e.stack));
 await page.route('**/api/weather**',route=>route.fulfill({status:503,body:'{"error":"test offline"}',contentType:'application/json'}));
 await page.addInitScript(()=>{
   window.__draws=[];window.__boards=[];
   const proto=CanvasRenderingContext2D.prototype,draw=proto.drawImage,stroke=proto.strokeRect;
   proto.drawImage=function(image,...args){if(this.canvas.id==='simCanvas'){const m=this.getTransform();window.__draws.push({src:image.src,m:[m.a,m.b,m.c,m.d,m.e,m.f],args});if(window.__draws.length>60)window.__draws.shift();}return draw.call(this,image,...args);};
   proto.strokeRect=function(x,y,w,h){if(this.canvas.id==='simCanvas'){const m=this.getTransform();window.__boards.push({x,y,w,h,m:[m.a,m.b,m.c,m.d,m.e,m.f]});if(window.__boards.length>40)window.__boards.shift();}return stroke.call(this,x,y,w,h);};
 });
 await page.goto('http://127.0.0.1:8765/',{waitUntil:'domcontentloaded'}); await page.waitForFunction(()=>BACKGROUND_VIEWS.every(v=>backgroundImages[v]?.complete));
 await page.evaluate(()=>{document.getElementById('introModal').style.display='none';['target','side','top','front'].forEach(v=>{const id='followArrow'+v[0].toUpperCase()+v.slice(1);document.getElementById(id).checked=false;});document.getElementById('useLos').checked=false;});
 for(const type of ['default','photo']) for(const view of ['target','side','top','front']) {
   await page.evaluate(({view,type})=>{
     changeView(view);setViewZoom('x',1);setViewPanUnbounded(0,0);backgroundStates[view].locked=false;
     if(type==='photo'){
       const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#cadbbf"/><circle cx="800" cy="700" r="30" fill="blue"/><circle cx="800" cy="200" r="30" fill="red"/></svg>';
       backgroundStates[view].dataUrl='data:image/svg+xml;base64,'+btoa(svg);backgroundStates[view].registration=null;
       loadRangeProfileImage(view,backgroundStates[view].dataUrl);
     }
   },{view,type});
   await page.waitForFunction(v=>backgroundImages[v]?.complete,view);
   await page.evaluate(()=>{resetTopBackgroundAlignment();document.getElementById('topBackgroundAlignStart').click();});
   const coordinates=await page.evaluate(view=>{
     const r=document.getElementById('simCanvas').getBoundingClientRect();
     return view==='side'?[{x:r.left+r.width*.2,y:r.top+r.height*.65},{x:r.left+r.width*.75,y:r.top+r.height*.55}]
       :[{x:r.left+r.width*.5,y:r.top+r.height*.8},{x:r.left+r.width*.52,y:r.top+r.height*.25}];
   },view);
   for(const p of coordinates) await page.mouse.click(p.x,p.y);
   assert(await page.evaluate(()=>!topBackgroundAlignMode && !!backgroundStates[currentView].registration?.imagePoints),`${type}/${view} alignment finished`);
   const verify=async(label)=>{
     const result=await page.evaluate(()=>{
       window.__draws=[];window.__boards=[];drawScene();
       const state=backgroundStates[currentView],record=window.__draws.at(-1);
       const dpr=window.devicePixelRatio||1;
       const m=record.m.map(n=>n/dpr),expected=getViewAlignmentPoints(currentView),pan=getViewPan(currentView);
       const points=state.registration.imagePoints.map(p=>BackgroundTransform.apply(m,p));
       const dest=[expected.archer,expected.target].map(p=>({x:p.x+pan.x,y:p.y+pan.y}));
       const error=Math.max(...points.map((p,i)=>Math.hypot(p.x-dest[i].x,p.y-dest[i].y)));
       let boardError=0;
       if(['target','front'].includes(currentView)) {
         const b=window.__boards.find(b=>b.w>0 && b.h>0);if(!b) throw new Error('actual target board missing');
         const bm=b.m.map(n=>n/dpr);const actual=[{x:b.x+b.w/2,y:b.y+b.h},{x:b.x+b.w/2,y:b.y}].map(p=>BackgroundTransform.apply(bm,p));
         boardError=Math.max(...actual.map((p,i)=>Math.hypot(p.x-points[i].x,p.y-points[i].y)));
       }
       return {error,boardError,m,registration:state.registration.matrix,rotation:state.rotation};
     });
     assert(result.error<0.002,`${type}/${view}/${label} anchor drift ${result.error}`);
     assert(result.boardError<0.002,`${type}/${view}/${label} drawn board mismatch ${result.boardError}`);
     report.maxAnchorError=Math.max(report.maxAnchorError,result.error,result.boardError);
     return result;
   };
   const before=await verify('aligned');
   await page.evaluate(()=>document.getElementById('backgroundResultLockToggle').click());
   const locked=await verify('lock');assert.deepStrictEqual(locked.m,before.m,'lock changed transform');
   await page.evaluate(()=>document.getElementById('backgroundResultLockToggle').click());
   const unlocked=await verify('unlock');assert.deepStrictEqual(unlocked.m,before.m,'unlock changed transform');
   const nudge=await page.evaluate(()=>{const before=getBackgroundRenderTransform(currentView,true);document.querySelector('[data-background-nudge="right"]').click();const after=getBackgroundRenderTransform(currentView,true);document.querySelector('[data-background-nudge="left"]').click();return {dx:after[4]-before[4],dy:after[5]-before[5]};});
   assert(Math.abs(nudge.dx-.5)<1e-7&&Math.abs(nudge.dy)<1e-7,'nudge not 0.5 CSS pixels');
   await page.evaluate(()=>document.getElementById('backgroundResultLockToggle').click());
   const guard=await page.evaluate(()=>{const before=JSON.stringify(backgroundStates[currentView].registration);applyBackgroundChanges(currentView,{offsetX:500,scale:2});return before===JSON.stringify(backgroundStates[currentView].registration);});assert(guard);
   for(const zoom of [.25,.5,1,2.5,8]) {await page.evaluate(z=>setViewZoom('x',z),zoom);await verify('zoom '+zoom);}
   await page.evaluate(()=>setViewPanUnbounded(347.5,-182.25));await verify('pan');
   await page.evaluate(()=>setDiagramAreaHeight(72));await page.waitForTimeout(80);await verify('area resize');
   await page.setViewportSize({width:760,height:950});await page.waitForTimeout(100);await verify('viewport resize');
   await page.evaluate(()=>{setViewZoom('x',1);setViewPanUnbounded(0,0);const id='followArrow'+currentView[0].toUpperCase()+currentView.slice(1);document.getElementById(id).checked=true;fireArrow();});
   await page.waitForTimeout(120);await verify('flying');
   await page.evaluate(()=>{isFlying=false;followFinalImpact=false;const id='followArrow'+currentView[0].toUpperCase()+currentView.slice(1);document.getElementById(id).checked=false;drawScene();});
   check(`${type}/${view}`,{alignment:true,lockUnchanged:true,nudge,zoomRange:[.25,8],resize:true,flight:true});
   await page.setViewportSize({width:1100,height:850});await page.waitForTimeout(70);
 }
 // Explicit profile save and single/all backup extraction include front and registration.
 const persistence=await page.evaluate(()=>{
   const select=document.getElementById('archeryRangeSelect');select.value=ARCHERY_RANGES[0].id;
   saveCurrentRangeDraft(); const key=getRangeProfileStorageKey(select.value);
   const before=localStorage.getItem(key);saveCurrentRangeProfile();
   const stored=JSON.parse(localStorage.getItem(key));
   const live=JSON.stringify(backgroundStates.front.registration);
   persistLastAppState();
   return {before,views:Object.keys(stored.backgrounds),frontImage:!!localStorage.getItem(getRangeProfileBackgroundStorageKey(select.value,'front')),matrix:live,profile:stored};
 });
 assert.equal(persistence.before,null,'draft made a saved profile');assert(persistence.frontImage);assert.equal(persistence.views.length,4);
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>BACKGROUND_VIEWS.every(v=>backgroundImages[v]?.complete));
 const restored=await page.evaluate(()=>({matrix:JSON.stringify(backgroundStates.front.registration),locked:backgroundStates.front.locked,src:backgroundStates.front.dataUrl}));
 assert.equal(restored.matrix,persistence.matrix,'reload changed front registration');assert(restored.locked);assert(restored.src.startsWith('data:image'));
 const isolation=await page.evaluate(()=>{
   const range=ARCHERY_RANGES[1];document.getElementById('archeryRangeSelect').value=range.id;applySelectedRangeProfile(range);
   return {allDefault:BACKGROUND_VIEWS.every(v=>backgroundStates[v].dataUrl===DEFAULT_BACKGROUND_ASSETS[v]),saved:localStorage.getItem(getRangeProfileStorageKey(range.id))};
 });assert(isolation.allDefault);assert.equal(isolation.saved,null);
 check('profile persistence',{frontReload:true,allFourViews:true,explicitSaveOnly:true,newRangeDefaults:true});
 assert.deepStrictEqual(report.errors,[]);
 await browser.close();report.pass=true;
 fs.writeFileSync('browser-report.json',JSON.stringify(report,null,2));
})().catch(e=>{report.pass=false;report.failure=e.stack;fs.writeFileSync('browser-report.json',JSON.stringify(report,null,2));console.error(e);process.exit(1);});
