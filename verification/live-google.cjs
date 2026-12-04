const {chromium}=require('playwright');const fs=require('fs'),assert=require('assert');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:900,height:900}});const messages=[],errors=[],tileResponses=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/google|Google|Maps|map|API/.test(m.text())) messages.push(m.text());});
 page.on('response',r=>{if(/google.*(kh|vt|tile)|khms|\/maps\/vt/.test(r.url()))tileResponses.push({status:r.status()});});
 await page.route('**/api/weather**',r=>r.fulfill({status:503,body:'{}'}));
 await page.goto('http://127.0.0.1:8765/',{waitUntil:'domcontentloaded'});await page.waitForTimeout(300);
 const key=String(process.env.GOOGLE_MAPS_TEST_KEY||'').trim();
 if(!key)throw new Error('GOOGLE_MAPS_TEST_KEY 환경변수에 사용자 API 키를 지정해 주세요.');
 await page.evaluate(key=>{document.getElementById('introModal').style.display='none';document.getElementById('googleMapsApiKeyInput').value=key;document.getElementById('topSatelliteMapEnabled').checked=true;changeView('top');connectGoogleSatelliteMap();},key);
 await page.waitForTimeout(6500);
 await page.waitForFunction(()=>topSatelliteMapState.sourcePoints?.length===2,{timeout:8000});
 await page.evaluate(()=>setTopSatelliteMapEditMode(true));await page.waitForTimeout(100);
 const sourceBefore=await page.evaluate(()=>topSatelliteMapState.sourcePoints);
 const physicalBefore=await page.evaluate(()=>['targetBearing','targetDistance','targetHeight'].map(id=>document.getElementById(id).value));
 const cameraBefore=await page.evaluate(()=>({center:normalizeMapPosition(topSatelliteMapState.map.getCenter()),zoom:topSatelliteMapState.map.getZoom()}));
 // Slanted manual GPS pair must rotate to the plane without changing the physical range inputs.
 await page.evaluate(()=>{const s=topSatelliteMapState;s.targetMarker.position={lat:s.result.target.latitude+.00012,lng:s.result.target.longitude+.00035};handleSatelliteMarkerDrag('target',s.targetMarker);});
 await page.waitForTimeout(150);assert.deepStrictEqual(await page.evaluate(()=>({center:normalizeMapPosition(topSatelliteMapState.map.getCenter()),zoom:topSatelliteMapState.map.getZoom()})),cameraBefore);
 assert.deepStrictEqual(await page.evaluate(()=>['targetBearing','targetDistance','targetHeight'].map(id=>document.getElementById(id).value)),physicalBefore);
 await page.evaluate(()=>setTopSatelliteMapEditMode(false));await page.waitForTimeout(150);
 const lockedSource=await page.evaluate(()=>topSatelliteMapState.sourcePoints);
 let maxMathError=0,maxDomError=0,maxSourceChange=0;
 const verify=async()=>{
   const data=await page.evaluate(()=>{
     const s=topSatelliteMapState;captureSatelliteSourcePoints();drawScene();const dest=getTopViewAlignmentPoints(),pan=getViewPan('top');
     const desired=[dest.archer,dest.target].map(p=>({x:p.x+pan.x,y:p.y+pan.y}));
     const actual=s.sourcePoints.map(p=>BackgroundTransform.apply(s.renderMatrix,p));
     const source=document.getElementById('topSatelliteSource'),canvasRect=document.getElementById('simCanvas').getBoundingClientRect();
     const dom=s.sourcePoints.map(p=>{const el=document.createElement('span');el.style.cssText=`position:absolute;left:${p.x}px;top:${p.y}px;width:0;height:0;pointer-events:none;`;source.append(el);const r=el.getBoundingClientRect();el.remove();return {x:r.left-canvasRect.left,y:r.top-canvasRect.top};});
     return {mathError:Math.max(...actual.map((p,i)=>Math.hypot(p.x-desired[i].x,p.y-desired[i].y))),domError:Math.max(...dom.map((p,i)=>Math.hypot(p.x-desired[i].x,p.y-desired[i].y))),points:s.sourcePoints,above:actual[1].y<actual[0].y,visible:!document.getElementById('topSatelliteMap').hidden,camera:{center:normalizeMapPosition(s.map.getCenter()),zoom:s.map.getZoom()}};
   });
   assert(data.mathError<1e-7);assert(data.domError<.3,JSON.stringify(data));assert(data.above&&data.visible);assert.deepStrictEqual(data.camera,cameraBefore);
   maxMathError=Math.max(maxMathError,data.mathError);maxDomError=Math.max(maxDomError,data.domError);
   for(let i=0;i<2;i++)maxSourceChange=Math.max(maxSourceChange,Math.hypot(data.points[i].x-lockedSource[i].x,data.points[i].y-lockedSource[i].y));
 };
 for(const z of [.25,.5,1,2.5,8]){await page.evaluate(z=>setViewZoom('x',z),z);await verify();}
 await page.evaluate(()=>setViewPanUnbounded(330.25,-120.5));await verify();
 await page.setViewportSize({width:430,height:860});await page.waitForTimeout(120);await verify();
 await page.evaluate(()=>setDiagramAreaHeight(72));await page.waitForTimeout(100);await verify();
 await page.evaluate(()=>{document.getElementById('followArrowTop').checked=true;fireArrow();});await page.waitForTimeout(120);await verify();
 await page.evaluate(()=>{isFlying=false;followFinalImpact=false;document.getElementById('followArrowTop').checked=false;});
 assert(maxSourceChange<1e-7,'CSS transform changed native tile anchor coordinates');
 const state=await page.evaluate(()=>({map:!!topSatelliteMapState.map,visible:!document.getElementById('topSatelliteMap').hidden,sourceSize:document.getElementById('topSatelliteSource').clientWidth,nativeLogoCount:document.querySelector('.satellite-attribution')?.querySelectorAll('img[alt*="Google"]').length||0,errorText:document.querySelector('.gm-err-container')?.innerText||'',bodyError:/Oops! Something went wrong|This page can.t load Google Maps correctly/.test(document.body.innerText)}));
 const report={environment:'localhost headless Chromium; desktop and 430px viewport',state,checks:{liveGpsRegistration:true,targetAboveArcher:true,pinMoveKeepsCamera:true,gpsLeavesPhysicsUnchanged:true,zoomRange:[.25,8],pan:true,areaAndViewportResize:true,flightFollow:true,nativeSourceAnchorStable:true},maxMathError,maxDomError,maxSourceChange,tileResponseCount:tileResponses.length,tileStatusCounts:tileResponses.reduce((a,r)=>{a[r.status]=(a[r.status]||0)+1;return a;},{}),messages:messages.map(s=>s.replaceAll(key,'[REDACTED_KEY]')),errors:errors.map(s=>s.replaceAll(key,'[REDACTED_KEY]'))};
 report.tilesVerified=state.map&&tileResponses.some(r=>r.status===200)&&!state.errorText&&!state.bodyError&&!messages.some(s=>/ApiNotActivated|BillingNotEnabled|RefererNotAllowed|InvalidKey|REQUEST_DENIED/.test(s));
 assert(report.tilesVerified&&state.nativeLogoCount>0&&errors.length===0);
 fs.writeFileSync('live-google-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));await browser.close();
})().catch(e=>{console.error(e.stack);process.exit(1);});
