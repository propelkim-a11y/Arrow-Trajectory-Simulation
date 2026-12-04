const {chromium}=require('playwright');const fs=require('fs'),assert=require('assert');
const report={checks:[],errors:[],maxError:0};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:900,height:900}});page.on('pageerror',e=>report.errors.push(e.stack));
 await page.route('**/api/weather**',r=>r.fulfill({status:503,body:'{}'}));
 await page.goto('http://127.0.0.1:8765/',{waitUntil:'domcontentloaded'});await page.waitForTimeout(200);
 await page.evaluate(()=>{
   const event={trigger(o,n){o.emit(n);}};
   class Map {
     constructor(element,options){this.element=element;this.listeners={};this.cameraWrites=0;this.options={...options};this.center=options.center;this.zoom=options.zoom;this.heading=options.heading||0;element.style.background='linear-gradient(45deg,#728469,#b1bba5)';this.emitLater();}
     emitLater(){setTimeout(()=>{this.overlay?.draw();this.emit('idle');},0);}
     emit(n){(this.listeners[n]||[]).forEach(f=>f());}
     addListener(n,f){(this.listeners[n]||=[]).push(f);return {remove(){}};}
     getCenter(){return this.center;}getZoom(){return this.zoom;}getHeading(){return this.heading;}
     setCenter(c){this.center=c;this.cameraWrites++;this.emitLater();}
     setZoom(z){this.zoom=z;this.cameraWrites++;this.emitLater();}
     setHeading(h){this.heading=h;this.cameraWrites++;this.emitLater();}
     setOptions(o){if(o.center)this.setCenter(o.center);if(o.zoom!==undefined)this.setZoom(o.zoom);if(o.heading!==undefined&&this.heading!==o.heading)this.setHeading(o.heading);Object.assign(this.options,o);}
     setMapTypeId(){}
   }
   class LatLng {constructor(lat,lng){this._lat=lat;this._lng=lng;}lat(){return this._lat;}lng(){return this._lng;}}
   class OverlayView {
     setMap(map){this.map=map;if(map){map.overlay=this;setTimeout(()=>this.draw(),0);}}
     getProjection(){if(!this.map)return null;const map=this.map;
       return {fromLatLngToContainerPixel(point){const ll=normalizeMapPosition(point),c=normalizeMapPosition(map.getCenter());const size=256*2**map.getZoom();const project=p=>{const sin=Math.sin(p.lat*Math.PI/180);return {x:(p.lng+180)/360*size,y:(.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*size};};const p=project(ll),cp=project(c);return {x:map.element.clientWidth/2+p.x-cp.x,y:map.element.clientHeight/2+p.y-cp.y};}};
     }
   }
   class AdvancedMarkerElement {constructor(o){Object.assign(this,o);this.listeners={};}addEventListener(n,f){(this.listeners[n]||=[]).push(f);}emit(n){(this.listeners[n]||[]).forEach(f=>f());}}
   class Polyline {constructor(o){Object.assign(this,o);}setPath(path){this.path=path;}setMap(map){this.map=map;}}
   window.google={maps:{importLibrary:async name=>name==='maps'?{Map}:{AdvancedMarkerElement},event,LatLng,OverlayView,Polyline}};
   document.getElementById('introModal').style.display='none';changeView('top');document.getElementById('topSatelliteMapEnabled').checked=true;
 });
 await page.evaluate(async()=>{const result=updateSatelliteMapPreview();await renderTopSatelliteMap(result);});
 await page.waitForFunction(()=>topSatelliteMapState.sourcePoints?.length===2);
 const verify=async(name)=>{
   const result=await page.evaluate(()=>{
     drawScene();syncTopSatelliteMapToPlane();const state=topSatelliteMapState;
     const css=getComputedStyle(document.getElementById('topSatelliteSource')).transform;
     const matrix=new DOMMatrix(css);const m=[matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f];
     const expected=getTopViewAlignmentPoints(),pan=getViewPan('top');
     const dest=[expected.archer,expected.target].map(p=>({x:p.x+pan.x,y:p.y+pan.y}));
     const actual=state.sourcePoints.map(p=>BackgroundTransform.apply(m,p));
     return {error:Math.max(...actual.map((p,i)=>Math.hypot(p.x-dest[i].x,p.y-dest[i].y))),points:actual,
       hidden:document.getElementById('topSatelliteMap').hidden,cameraWrites:state.map.cameraWrites,
       center:normalizeMapPosition(state.map.getCenter()),zoom:state.map.getZoom(),sourceWidth:state.sourceWidth};
   });assert(result.error<.15,`${name}: ${result.error}`);assert(!result.hidden);
   assert(result.points[1].y<result.points[0].y,'target must be above archer');report.maxError=Math.max(report.maxError,result.error);return result;
 };
 await page.evaluate(()=>setTopSatelliteMapEditMode(true));
 const editTransform=await page.evaluate(()=>document.getElementById('topSatelliteSource').style.transform);assert(editTransform.startsWith('translate'));
 const cameraBefore=await page.evaluate(()=>({c:topSatelliteMapState.map.getCenter(),z:topSatelliteMapState.map.getZoom()}));
 const physicsBefore=await page.evaluate(()=>['targetBearing','targetDistance','targetHeight'].map(id=>document.getElementById(id).value));
 await page.evaluate(()=>{const state=topSatelliteMapState;state.targetMarker.emit('gmp-dragstart');state.targetMarker.position={lat:state.result.target.latitude+.00004,lng:state.result.target.longitude+.0002};state.targetMarker.emit('gmp-dragend');});
 await page.waitForTimeout(40);
 assert.deepStrictEqual(await page.evaluate(()=>({c:topSatelliteMapState.map.getCenter(),z:topSatelliteMapState.map.getZoom()})),cameraBefore,'pin drag changed viewport');
 assert.deepStrictEqual(await page.evaluate(()=>['targetBearing','targetDistance','targetHeight'].map(id=>document.getElementById(id).value)),physicsBefore,'GPS changed physical inputs');
 const seeded=await page.evaluate(()=>!!googleSatelliteMapState.manualPositions?.archer&&!!googleSatelliteMapState.manualPositions?.target);assert(seeded);
 await page.evaluate(()=>setTopSatelliteMapEditMode(false));const locked=await verify('locked');
 for(const zoom of [.25,.5,1,2.5,8]){await page.evaluate(z=>setViewZoom('x',z),zoom);await verify('zoom '+zoom);}
 await page.evaluate(()=>setViewPanUnbounded(540.25,-430.75));await verify('pan');
 await page.setViewportSize({width:430,height:860});await page.waitForTimeout(80);await verify('viewport resize');
 await page.evaluate(()=>setDiagramAreaHeight(75));await page.waitForTimeout(80);await verify('area resize');
 await page.evaluate(()=>{document.getElementById('followArrowTop').checked=true;fireArrow();});await page.waitForTimeout(150);await verify('flight');
 await page.evaluate(()=>{isFlying=false;followFinalImpact=false;document.getElementById('followArrowTop').checked=false;document.getElementById('velocity').dispatchEvent(new Event('input',{bubbles:true}));});await page.waitForTimeout(50);
 const end=await verify('refresh');assert.equal(end.cameraWrites,locked.cameraWrites,'locked scene altered Google camera');
 const stored=await page.evaluate(()=>{saveCurrentRangeProfile();const p=JSON.parse(localStorage.getItem(getRangeProfileStorageKey(getSelectedArcheryRange().id)));return {camera:p.satelliteSettings.sourceCamera,gps:p.satellitePositions,locked:p.satelliteSettings.locked};});assert(stored.camera&&stored.gps&&stored.locked);
 const storedCamera = stored.camera;
 await page.evaluate(()=>{const state=topSatelliteMapState;state.map.setCenter({lat:10,lng:20});state.map.setZoom(12);applySelectedRangeProfile(getSelectedArcheryRange());});
 await page.waitForTimeout(100);
 const restoredCamera=await page.evaluate(()=>({center:normalizeMapPosition(topSatelliteMapState.map.getCenter()),zoom:topSatelliteMapState.map.getZoom()}));
 assert.deepStrictEqual(restoredCamera,{center:storedCamera.center,zoom:storedCamera.zoom},'same-range profile failed camera restore');
 const toggled=await page.evaluate(async()=>{let calls=0;const original=drawScene;drawScene=function(){calls++;return original();};document.getElementById('topSatelliteMapEnabled').checked=false;document.getElementById('topSatelliteMapEnabled').dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,20));drawScene=original;return {calls,hidden:document.getElementById('topSatelliteMap').hidden};});assert(toggled.calls>0&&toggled.hidden);
 report.checks.push({name:'review fixes/satellite',sameRangeCameraRestore:true,toggleRedraw:true});
 report.checks.push({name:'dynamic satellite mock',gpsTwoAnchor:true,autoRotation:true,lockedCameraUnchanged:true,pinCameraUnchanged:true,gpsPhysicsIndependent:true,profileCameraSaved:true,zoomRange:[.25,8],flight:true});
 assert.deepStrictEqual(report.errors,[]);report.pass=true;fs.writeFileSync('satellite-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));await browser.close();
})().catch(e=>{report.pass=false;report.failure=e.stack;fs.writeFileSync('satellite-report.json',JSON.stringify(report,null,2));console.error(e);process.exit(1);});
