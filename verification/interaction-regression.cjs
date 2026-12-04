const {chromium}=require('playwright');const fs=require('fs'),assert=require('assert');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});const page=await browser.newPage({viewport:{width:430,height:860},deviceScaleFactor:2});const errors=[];page.on('pageerror',e=>errors.push(e.stack));page.on('dialog',d=>d.accept());await page.route('**/api/weather**',r=>r.fulfill({status:503,body:'{}'}));await page.goto('http://127.0.0.1:8765/');await page.waitForFunction(()=>BACKGROUND_VIEWS.every(v=>backgroundImages[v]?.complete));await page.evaluate(()=>{document.getElementById('introModal').style.display='none';document.getElementById('useLos').checked=false;});
const report={checks:[],errors};
for(const view of ['target','side','top','front']) {
 const pinch=await page.evaluate(view=>{
   changeView(view);document.getElementById('followArrow'+view[0].toUpperCase()+view.slice(1)).checked=false;setViewZoom('x',1);setViewPanUnbounded(17,-21);
   const el=document.getElementById('simCanvas'),r=el.getBoundingClientRect();
   const center={x:r.width*.48,y:r.height*.52};
   const world=BackgroundTransform.apply(BackgroundTransform.inverse(BackgroundTransform.frameMatrix(getViewSceneFrame(view),getViewPan(view))),center);
   const emit=(type,spread,dx,dy)=>{const touches=[-1,1].map((sign,i)=>new Touch({identifier:i,target:el,clientX:r.left+center.x+sign*spread+dx,clientY:r.top+center.y+dy}));el.dispatchEvent(new TouchEvent(type,{touches,changedTouches:touches,bubbles:true,cancelable:true}));};
   emit('touchstart',25,0,0);emit('touchmove',75,12,-8);
   const actual=BackgroundTransform.apply(BackgroundTransform.frameMatrix(getViewSceneFrame(view),getViewPan(view)),world);
   el.dispatchEvent(new TouchEvent('touchend',{touches:[],bubbles:true}));
   return {zoom:getViewZoom(view),error:Math.hypot(actual.x-center.x-12,actual.y-center.y+8),rectTop:r.top};
 },view);console.log(view,pinch);assert(pinch.error<.002&&Math.abs(pinch.zoom-3)<1e-5, JSON.stringify(pinch));report.checks.push({name:`mobile pinch/${view}`,...pinch});
}
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="orange"/></svg>';
await page.evaluate(()=>{changeView('front');backgroundStates.front.locked=false;});
await page.setInputFiles('#backgroundFileInput',{name:'test.svg',mimeType:'image/svg+xml',buffer:Buffer.from(svg)});
await page.evaluate(()=>changeView('top'));
await page.waitForFunction(()=>backgroundStates.front.dataUrl.startsWith('data:image/jpeg'));
assert(await page.evaluate(()=>!backgroundStates.top.dataUrl.startsWith('data:image/jpeg')&&!!backgroundImages.front));
report.checks.push({name:'upload async view isolation',pass:true});
const backup=await page.evaluate(()=>{
 changeView('front');applyBackgroundChanges('front',{rotation:-12,scale:1.3});backgroundStates.front.locked=true;saveCurrentRangeProfile();
 const range=getSelectedArcheryRange();const all=collectAllRangeProfilesForBackup();const item=all.find(p=>p.range.id===range.id);
 return {format:'arrow-simulator-range-profile',formatVersion:1,...item};
});assert(backup.backgroundDataUrls.front.startsWith('data:image/jpeg'));assert(backup.profile.backgrounds.front.registration);
const singlePayload=JSON.stringify(backup),allPayload=JSON.stringify({format:'arrow-simulator-range-profiles',profiles:[backup]});
await page.evaluate(()=>{const range=getSelectedArcheryRange();localStorage.removeItem(getRangeProfileStorageKey(range.id));BACKGROUND_VIEWS.forEach(v=>localStorage.removeItem(getRangeProfileBackgroundStorageKey(range.id,v)));applySelectedRangeProfile(range);});
await page.setInputFiles('#rangeProfileFileInput',{name:'single.json',mimeType:'application/json',buffer:Buffer.from(singlePayload)});
await page.waitForFunction(()=>backgroundStates.front.dataUrl.startsWith('data:image/jpeg'));
assert.deepStrictEqual(await page.evaluate(()=>backgroundStates.front.registration),backup.profile.backgrounds.front.registration);
assert(await page.evaluate(()=>backgroundStates.front.locked));report.checks.push({name:'single backup restore',frontImage:true,registration:true,screen:true});
await page.evaluate(()=>{const range=getSelectedArcheryRange();localStorage.removeItem(getRangeProfileStorageKey(range.id));BACKGROUND_VIEWS.forEach(v=>localStorage.removeItem(getRangeProfileBackgroundStorageKey(range.id,v)));applySelectedRangeProfile(range);});
await page.setInputFiles('#allRangeProfilesFileInput',{name:'all.json',mimeType:'application/json',buffer:Buffer.from(allPayload)});await page.waitForFunction(()=>backgroundStates.front.dataUrl.startsWith('data:image/jpeg'));
assert.deepStrictEqual(await page.evaluate(()=>backgroundStates.front.registration),backup.profile.backgrounds.front.registration);report.checks.push({name:'all backup restore',frontImage:true,registration:true});
// Draft edited after explicit save survives restart but cannot silently alter saved profile.
const before=await page.evaluate(()=>JSON.parse(localStorage.getItem(getRangeProfileStorageKey(getSelectedArcheryRange().id))).backgrounds.front.registration);
const draftMatrix=await page.evaluate(()=>{backgroundStates.front.locked=false;applyBackgroundChanges('front',{offsetX:43.5});saveBackgroundState('front');persistLastAppState();return backgroundStates.front.registration;});
assert.notDeepStrictEqual(draftMatrix,before);
await page.reload();await page.waitForFunction(()=>backgroundImages.front?.complete);
assert.deepStrictEqual(await page.evaluate(()=>backgroundStates.front.registration),draftMatrix);assert.deepStrictEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem(getRangeProfileStorageKey(getSelectedArcheryRange().id))).backgrounds.front.registration),before);
report.checks.push({name:'unsaved last state versus explicit saved profile',restartDraft:true,savedProfileUnchanged:true});
// A-range asynchronous upload must not land in B-range.
await page.evaluate(()=>{window.__compress=compressBackgroundImage;compressBackgroundImage=(file,ready)=>{window.__ready=ready;};changeView('top');backgroundStates.top.locked=false;});
await page.setInputFiles('#backgroundFileInput',{name:'pending.svg',mimeType:'image/svg+xml',buffer:Buffer.from(svg)});
const race=await page.evaluate(()=>{const range=ARCHERY_RANGES[2];document.getElementById('archeryRangeSelect').value=range.id;applySelectedRangeProfile(range);window.__ready('data:image/jpeg;base64,STALE');compressBackgroundImage=window.__compress;return backgroundStates.top.dataUrl;});assert.equal(race,'default-background-top.svg');report.checks.push({name:'upload range-switch race',staleUploadDiscarded:true});
// Storage quota: failed write must return false and restore all five original keys.
const quota=await page.evaluate(()=>{saveCurrentRangeProfile();const range=getSelectedArcheryRange();const keys=[getRangeProfileStorageKey(range.id),...BACKGROUND_VIEWS.map(v=>getRangeProfileBackgroundStorageKey(range.id,v))];const before=keys.map(k=>localStorage.getItem(k));const original=Storage.prototype.setItem;let fail=true;Storage.prototype.setItem=function(k,v){if(fail&&k===getRangeProfileBackgroundStorageKey(range.id,'front')){fail=false;throw new DOMException('Injected quota','QuotaExceededError');}return original.call(this,k,v);};const result=saveCurrentRangeProfile();Storage.prototype.setItem=original;return {result,unchanged:JSON.stringify(before)===JSON.stringify(keys.map(k=>localStorage.getItem(k)))};});assert(!quota.result&&quota.unchanged);report.checks.push({name:'quota rollback',saved:false,previousProfileAndPhotosIntact:true});
// Simulate newest screen snapshot with stale draft and no termination save.
await page.evaluate(()=>{saveCurrentRangeDraft();window.removeEventListener('pagehide',persistLastAppState);window.removeEventListener('beforeunload',persistLastAppState);saveCurrentRangeDraft=()=>{};changeView('top');setViewZoom('x',4.5);setViewPanUnbounded(91.25,-39.5);saveScreenSettingsSnapshot();});
await page.reload();await page.waitForFunction(()=>backgroundImages.top?.complete);
const forced=await page.evaluate(()=>({zoom:getViewZoom('top'),pan:getViewPan('top')}));assert.equal(forced.zoom,4.5);assert.deepStrictEqual(forced.pan,{x:91.25,y:-39.5});report.checks.push({name:'latest screen snapshot beats old draft',zoomPanRestored:true});
const manualRotation=await page.evaluate(()=>{changeView('side');backgroundStates.side.locked=false;applyBackgroundChanges('side',{rotation:-7});document.getElementById('topBackgroundAlignStart').click();const r=document.getElementById('simCanvas').getBoundingClientRect();for(const p of [{x:.15,y:.7},{x:.75,y:.6}])handleTopBackgroundAlignmentTap({clientX:r.left+r.width*p.x,clientY:r.top+r.height*p.y,cancelable:false});return {rotation:backgroundStates.side.rotation,finished:!topBackgroundAlignMode,registered:!!backgroundStates.side.registration.imagePoints};});assert(manualRotation.rotation===-7&&manualRotation.finished&&manualRotation.registered);report.checks.push({name:'manual rotation retained during two-point registration',degrees:-7});
const apiRace=await page.evaluate(async()=>{const ids=[];loadGoogleMapsApi=()=>new Promise(resolve=>window.__resolveApi=resolve);renderGoogleSatelliteMap=async r=>{};renderTopSatelliteMap=async r=>{ids.push(r.range.id);};document.getElementById('googleMapsApiKeyInput').value='TEST_NOT_REAL';googleSatelliteMapState.key='';const pending=connectGoogleSatelliteMap();const range=ARCHERY_RANGES[3];document.getElementById('archeryRangeSelect').value=range.id;applySelectedRangeProfile(range);window.__resolveApi();await pending;return {ids,selected:range.id};});assert(apiRace.ids.length>0&&apiRace.ids.every(id=>id===apiRace.selected));report.checks.push({name:'API await range-switch race',usesLatestRange:true});
assert.deepStrictEqual(errors,[]);report.pass=true;fs.writeFileSync('interaction-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));await browser.close();})().catch(e=>{console.error(e.stack);process.exit(1);});
