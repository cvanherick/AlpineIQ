import { createTerrain3D } from './terrain-3d.js';
import { createSnowOverlay } from './snow-overlay.js';

const $ = id => document.getElementById(id);
const mountain = $('mountain');
const requestedMountain = new URLSearchParams(location.search).get('mountain');
const slug = requestedMountain === 'alpine-meadows' ? 'palisades' : requestedMountain;
if ([...mountain.options].some(o => o.value === slug)) mountain.value = slug;

const root = mountain.value + '/';
document.title = mountain.selectedOptions[0].text + ' · AlpineIQ Terrain';
const resortSites = {
  sierra: 'https://www.sierraattahoe.com/',
  mammoth: 'https://www.mammothmountain.com/',
};
if (resortSites[mountain.value]) {
  $('resort-site').href = resortSites[mountain.value];
  $('resort-site').textContent = 'Resort site ↗';
}
const canvas = $('map'), ctx = canvas.getContext('2d');
const colors = {novice:'#16885e',easy:'#16885e',intermediate:'#176bc9',advanced:'#192539',
  expert:'#713298',extreme:'#713298',lift:'#b0441b',peak:'#123b40',unknown:'#726d67'};
const slope = ['#abcabe','#f0db91','#efa153','#d5684a','#8b3555','#532763'];
const aspect = ['#4474bd','#55b6cc','#67c694','#c0ce7a','#f1ba60','#e6805d','#bc699b','#81519d'];
const directions = ['N','NE','E','SE','S','SW','W','NW'];
const clamp = (v,a,b) => Math.max(a, Math.min(b,v));
const rgb = hex => hex.slice(1).match(/../g).map(c=>parseInt(c,16));
let metric = false, layer = 0, selected;
const elev = m => Math.round(metric ? m : m*3.28084).toLocaleString('en-US') + (metric?' m':' ft');
const lengthText = m => (m/(metric?1000:1609.344)).toFixed(2)+(metric?' km':' mi');
async function get(file) {
  const res = await fetch(root+file);
  if (!res.ok) throw Error(file);
  return file.endsWith('json') ? res.json() :
    new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
Promise.all(['relief.json','ski.json','height.bin'].map(get)).then(init).catch(error=>{
  console.error(error);
  $('cursor').textContent='Terrain failed to load. Refresh to retry.';
});
function init([meta,features,buffer]) {
  const {width:w,height:h,west,north,dx,dy} = meta;
  const mx = 111320*dx*Math.cos((north-h*dy/2)*Math.PI/180), my=111000*dy;
  if (buffer.byteLength !== w * h * 2) throw new Error('Incomplete elevation grid');
  const encoded = new DataView(buffer);
  const z = new Uint16Array(w * h);
  let lo=Infinity, hi=-Infinity;
  for(let i=0;i<z.length;i++){
    z[i] = encoded.getInt16(2 * i, true) + (i % w ? z[i - 1] : 0);
    lo=Math.min(lo,z[i]); hi=Math.max(hi,z[i]);
  }
  const index = (x,y) => clamp(Math.floor(y/my),0,h-1)*w+clamp(Math.floor(x/mx),0,w-1);
  const altitude = p => z[index(...p)]/10;
  const toMap = (lon, lat) => [(lon - west) * mx / dx, (north - lat) * my / dy];
  const toCoords = ([x, y]) => [west + x / mx * dx, north - y / my * dy];
  const bounds = [west, north - h * dy, west + w * dx, north];
  const runPoints = features.filter(feature => feature.kind === 'run').flatMap(feature => feature.points);
  const longitudes = runPoints.map(([lon]) => lon);
  const latitudes = runPoints.map(([, lat]) => lat);
  const resortBounds = runPoints.length ? [
    Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes),
  ] : bounds;
  let textureDirty = true;
  let sampledPoint;
  const snow = createSnowOverlay({
    bounds, resortBounds, rockUrl: root + 'rock.json', toMap,
    elevationAt: (lon, lat) => altitude(toMap(lon, lat)),
    useMetric: () => metric,
    initial: new URLSearchParams(location.search).get('snow'),
    initialDaily: new URLSearchParams(location.search).get('range') === '14d',
    redraw: () => { textureDirty = true; draw(); },
    resetPoint: () => { sampledPoint = null; },
  });
  mountain.onchange = () => {
    const params = new URLSearchParams({ mountain: mountain.value });
    if (snow.active()) params.set('snow', snow.active());
    if (show3D) params.set('view', '3d');
    if (snow.daily()) params.set('range', '14d');
    location.assign('?' + params);
  };
  const angle=new Float32Array(z.length), facing=new Uint8Array(z.length);
  const shade=new Float32Array(z.length);
  for(let i=0;i<z.length;i++){
    const east=(z[i%w===w-1?i:i+1]-z[i%w?i-1:i])/(20*mx);
    const south=(z[i+w>=z.length?i:i+w]-z[i<w?i:i-w])/(20*my);
    const rise=Math.hypot(east,south);
    angle[i]=Math.atan(rise)*180/Math.PI;
    facing[i]=Math.round(Math.atan2(-east,south)*4/Math.PI+8)%8;
    shade[i]=clamp(.52+.62*(.65+.55*east+.52*south)/Math.sqrt(1+rise*rise),.36,1.1);
  }
  const raster=document.createElement('canvas');
  raster.width=w; raster.height=h;
  const rc=raster.getContext('2d'), pixels=rc.createImageData(w,h);
  const terrain = ['#81aa9b', '#aec4a5', '#cad1aa', '#d9cbb1', '#e9e3d7', '#f5f4eb'].map(rgb);
  const palettes=[terrain,slope.map(rgb),aspect.map(rgb)];
  function paint(){
    const data=pixels.data, pal=palettes[layer], contours=$('lines').checked;
    for(let i=0;i<z.length;i++){
      const t=(z[i]-lo)/(hi-lo)*4.999, k=Math.floor(t);
      let light=shade[i];
      const band=Math.floor(z[i]/200);
      if(contours && i>=w && i%w && (Math.floor(z[i-1]/200)!==band || Math.floor(z[i-w]/200)!==band))
        light*=band%5?.86:.63;
      let col = pal;
      if (layer === 1) col = pal[Math.min(5, Math.floor(angle[i] / 10))];
      if (layer === 2) col = angle[i] < 1 ? [191, 199, 193] : pal[facing[i]];
      for(let j=0;j<3;j++) data[4*i+j]=light*(layer?col[j]:pal[k][j]+(t-k)*(pal[k+1][j]-pal[k][j]));
      data[4*i+3]=255;
    }
    rc.putImageData(pixels,0,0);
    textureDirty = true;
    legend();
  }
  function legend(){
    const labels=[['Easy','Intermediate','Advanced','Expert / extreme','Lift'],
      ['0–10°','10–20°','20–30°','30–40°','40–50°','50°+'],[...directions, 'Flat <1°']][layer];
    const swatches=[[colors.easy,colors.intermediate,colors.advanced,colors.expert,colors.lift],slope,[...aspect, '#bfc7c1']][layer];
    $('legend').innerHTML=labels.map((s,i)=>'<span><i style="background:'+swatches[i]+'"></i>'+s+'</span>').join('')+
      ($('lines').checked?'<span>Contours every '+elev(20)+'</span>':'');
  }
  for(const f of features){
    f.xy=f.points.map(([lon,lat])=>[(lon-west)*mx/dx,(north-lat)*my/dy]);
    f.color=colors[f.kind]||colors[f.rating]||colors.unknown;
    f.path=new Path2D();
    f.xy.forEach(p=>f.path.lineTo(...p));
  }
  const connector = features.find(f => f.kind === 'lift' && f.name === 'Base to Base Gondola');
  const mountainAreas = connector && mountain.value === 'palisades'
    ? [
      { name: 'Olympic Valley', point: connector.xy.reduce((north, point) => point[1] < north[1] ? point : north) },
      { name: 'Alpine Meadows', point: connector.xy.reduce((south, point) => point[1] > south[1] ? point : south) },
    ]
    : [];
  const visible = f => $(f.kind).checked;
  let W,H,cx,cy,scale,base;
  const scene = $('scene');
  const texture = document.createElement('canvas');
  // Power-of-two textures allow mipmaps on WebGL 1 when zoomed out.
  texture.width = w > 1500 ? 2048 : 1024;
  texture.height = 1024;
  let renderer, show3D = false, rotation = -.24, tilt = .88;
  const view = () => ({ width: W, height: H, cx, cy, scale, rotation, tilt });
  const project = ([x, y]) => show3D
    ? renderer.project(x, y, view()) : [W / 2 + (x - cx) * scale, H / 2 + (y - cy) * scale];
  const inverse = (x, y) => show3D
    ? renderer.pick(x, y, view()) : [cx + (x - W / 2) / scale, cy + (y - H / 2) / scale];
  function fit(points){
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const a=Math.min(...xs),b=Math.max(...xs),c=Math.min(...ys),d=Math.max(...ys);
    cx=(a+b)/2;cy=(c+d)/2;
    scale=Math.min(W*.9/Math.max(1,b-a),H*.72/Math.max(1,d-c),base*12);
  }
  function home(){
    W=$('viewer').clientWidth;H=$('viewer').clientHeight;
    const ratio=window.devicePixelRatio||1;
    canvas.width=W*ratio;canvas.height=H*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    if (renderer && (scene.width !== canvas.width || scene.height !== canvas.height)) {
      scene.width = canvas.width; scene.height = canvas.height;
    }
    base=Math.min(W/(w*mx),H/(h*my));
    fit(features.filter(f=>f.kind!=='peak').flatMap(f=>f.xy));
    draw();
  }
  function drawTexture(target, active, strokeScale) {
    target.save();
    target.beginPath();
    target.rect(0, 0, w * mx, h * my);
    target.clip();
    target.drawImage(raster, 0, 0, w * mx, h * my);
    snow.paint(target);
    target.lineCap=target.lineJoin='round';
    for(const f of active){
      if(f.kind==='peak') continue;
      const lift=f.kind==='lift', focus=f===selected;
      target.globalAlpha = focus ? 1 : selected ? 0.36 : layer ? 0.54 : 0.95;
      target.strokeStyle=focus?'#fff6c2':'#ffffffbf';
      target.lineWidth=(focus?7:lift?3.5:2.8)/strokeScale;
      target.stroke(f.path);
      target.strokeStyle=focus?'#e65015':f.color;
      target.lineWidth=(focus?4:lift?2:1.55)/strokeScale;
      if(lift) target.setLineDash([5/strokeScale,3/strokeScale]);
      target.stroke(f.path);target.setLineDash([]);
      if(lift) for(const p of [f.xy[0],f.xy.at(-1)]){
        target.fillStyle='#812e13';target.fillRect(p[0]-2/strokeScale,p[1]-2/strokeScale,4/strokeScale,4/strokeScale);
      }
    }
    target.restore();
  }

  function refreshTexture(active) {
    const target = texture.getContext('2d');
    const textureScaleX = texture.width / (w * mx);
    const textureScaleY = texture.height / (h * my);
    target.setTransform(textureScaleX, 0, 0, textureScaleY, 0, 0);
    drawTexture(target, active, Math.min(textureScaleX, textureScaleY) * 1.35);
    renderer.setTexture(texture);
    textureDirty = false;
  }

  function draw(){
    cx=clamp(cx,0,w*mx);cy=clamp(cy,0,h*my);
    ctx.clearRect(0,0,W,H);
    const active = features.filter(visible).sort((a, b) =>
      Number(a === selected) - Number(b === selected) || Number(a.kind === 'lift') - Number(b.kind === 'lift'));
    if (show3D) {
      if (textureDirty) refreshTexture(active);
      renderer.draw(view());
    } else {
      ctx.save();
      ctx.translate(...project([0,0]));
      ctx.scale(scale,scale);
      drawTexture(ctx, active, scale);
      ctx.restore();
    }
    for (const f of active) {
      if (f.kind !== 'peak') continue;
      const [x, y] = project(f.xy[0]);
      ctx.beginPath();
      ctx.arc(x, y, f === selected ? 5 : 3, 0, 2 * Math.PI);
      ctx.fillStyle = f === selected ? '#e65015' : colors.peak;
      ctx.fill();
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const used=[[0,0,275,105],[W-65,0,W,250],[0,H-70,260,H]];
    ctx.textAlign='center';ctx.lineJoin='round';
    ctx.font = 'bold 13px system-ui';
    for (const area of mountainAreas) {
      const [x, y] = project(area.point);
      const width = ctx.measureText(area.name).width + 16;
      if (x < width / 2 || x > W - width / 2 || y < 36 || y > H - 15 ||
          used.some(([l, t, a, b]) => x + width / 2 > l && x - width / 2 < a && y > t && y - 25 < b)) continue;
      used.push([x - width / 2, y - 25, x + width / 2, y + 4]);
      ctx.fillStyle = '#153c41ef';
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - 24, width, 21, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(area.name, x, y - 9);
    }

    for(const f of active.reverse().sort((a,b)=>Number(b===selected)-Number(a===selected)||Number(b.kind==='peak')-Number(a.kind==='peak'))){
      const peak=f.kind==='peak';
      if(f!==selected && (f.kind==='run' && scale<base*2.3 || f.name==='Unnamed segment')) continue;
      const p=f.xy[Math.floor(f.xy.length/2)], [x,y]=project(f.xy.length===2?f.xy[0].map((v,i)=>(v+p[i])/2):p);
      const label=peak?'▲ '+f.name+' · '+elev(altitude(p)):f.name;
      ctx.font=(peak?'bold 12':'600 11')+'px system-ui';
      const r=ctx.measureText(label).width/2+5;
      if(x<r || x>W-r || y<16 || y>H-5 || used.some(([l,t,a,b])=>x+r>l&&x-r<a&&y>t&&y-16<b)) continue;
      used.push([x-r,y-16,x+r,y+4]);
      ctx.lineWidth=3.5;ctx.strokeStyle='#fffffff0';ctx.strokeText(label,x,y-5);
      ctx.fillStyle=f.kind==='lift'?'#7f3018':'#102d37';ctx.fillText(label,x,y-5);
    }
    if (snow.active() === 'depth' && .00833 / dx * mx * scale > 43) {
      ctx.font = 'bold 12px system-ui';
      for (const label of snow.depthLabels()) {
        const [x, y] = project(label.position);
        const r = ctx.measureText(label.text).width / 2 + 6;
        if (x < r || x > W - r || y < 16 || y > H - 10 ||
            used.some(([l, t, a, b]) => x + r > l && x - r < a && y + 9 > t && y - 9 < b)) continue;
        used.push([x - r, y - 9, x + r, y + 9]);
        ctx.fillStyle = '#f9fcfbeb';
        ctx.beginPath();
        ctx.roundRect(x - r, y - 10, 2 * r, 18, 5);
        ctx.fill();
        ctx.fillStyle = '#143651';
        ctx.fillText(label.text, x, y + 3);
      }
    }
    if (sampledPoint && snow.active()) {
      const [x, y] = project(sampledPoint);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, 2 * Math.PI);
      ctx.fillStyle = '#182e46';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const dist=[1000,500,250,100,50,25,10,5,1].find(m=>m*scale*(metric?1:.3048)<100);
    $('scale').style.width=dist*scale*(metric?1:.3048)+'px';
    $('scale').textContent=dist+(metric?' m':' ft');
    $('scale').hidden = show3D;
    $('north').querySelector('span').style.transform = show3D ? 'rotate(' + -rotation + 'rad)' : '';
    inspect(W/2,H/2);
  }
  function inspect(x,y){
    const point = inverse(x, y);
    if (!point || point[0] < 0 || point[1] < 0 || point[0] >= w * mx || point[1] >= h * my) {
      $('cursor').textContent = 'Outside terrain coverage';
      return;
    }
    const i = index(...point);
    $('cursor').textContent = elev(z[i] / 10) + ' · ' + angle[i].toFixed(1) + '° ' +
      (angle[i] < 1 ? 'flat' : directions[facing[i]]) + snow.snowText(...toCoords(point));

  }
  function inspectSnow(point) {
    if (!snow.active()) return;
    sampledPoint = point;
    snow.inspect(...toCoords(point));
  }
  function detail(){
    const box=$('detail');
    box.replaceChildren();
    if(!selected){
      box.textContent='Select a run or lift for its elevation profile.';
      return;
    }
    const {xy,kind,name,rating,id}=selected;
    const title=document.createElement('b');title.textContent=name;
    box.append(title, (rating||kind).replaceAll('_',' ')+' · '+elev(altitude(xy[0])));
    if(xy.length>1){
      const samples=[[0,altitude(xy[0])]];
      let total=0;
      for(let i=1;i<xy.length;i++){
        const [x,y]=xy[i-1],a=xy[i][0]-x,b=xy[i][1]-y;
        const dist=Math.hypot(a,b),n=Math.ceil(dist/8);
        for(let j=1;j<=n;j++) samples.push([total+dist*j/n,altitude([x+a*j/n,y+b*j/n])]);
        total+=dist;
      }
      const values=samples.map(p=>p[1]),min=Math.min(...values),max=Math.max(...values);
      box.append(' → '+elev(values.at(-1)));
      const points=samples.map(([d,v])=>[260*d/(total||1),59-54*(v-min)/(max-min||1)].join(',')).join(' ');
      box.insertAdjacentHTML('beforeend','<svg viewBox="0 0 260 64" role="img" aria-label="Ground elevation along mapped segment"><polygon fill="#acd8c7" points="0,64 '+points+' 260,64"/><polyline fill="none" stroke="#196653" stroke-width="2" points="'+points+'"/></svg>');
      box.append(lengthText(total)+' mapped · '+elev(max-min)+' vertical range');
    }
    const link=document.createElement('a');
    link.href='https://www.openstreetmap.org/'+(kind==='peak'?'node':'way')+'/'+id;
    link.textContent='View mapped '+kind+' ↗';
    box.append(document.createElement('br'),link);
  }
  function list(){
    const scroll = $('directory').scrollTop;
    const entries=features.filter(f=>visible(f)&&f.name.toLowerCase().includes($('search').value.trim().toLowerCase()))
      .sort((a,b)=>a.name.localeCompare(b.name));
    $('count').textContent=entries.length+' MAPPED FEATURES';
    $('directory').replaceChildren(...entries.map(f=>{
      const btn=document.createElement('button'),icon=document.createElement('i'),label=document.createElement('span');
      icon.style.background=f.color;label.textContent=f.kind==='run'?f.rating||'run':f.kind;
      btn.append(label,icon,f.name);btn.setAttribute('aria-pressed',f===selected);
      btn.onclick = () => {
        choose(f === selected ? null : f, true);
        $('directory').children[entries.indexOf(f)]?.focus({ preventScroll: true });
      };
      return btn;
    }));
    $('directory').scrollTop = scroll;
  }
  function choose(f,focus=false){
    selected=f;
    if (f && focus) {
      fit(f.xy);
      const midpoint = f.xy[Math.floor(f.xy.length / 2)];
      inspectSnow(midpoint);
    }
    textureDirty = true;
    detail();list();draw();
  }
  function zoom(factor,x=W/2,y=H/2){
    const point = show3D ? null : inverse(x, y);
    scale=clamp(scale*factor,base,base*16);
    if (point) {
      cx=point[0]-(x-W/2)/scale;
      cy=point[1]-(y-H/2)/scale;
    }
    draw();
  }
  const pointers=new Map();
  let start,drag;
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,[e.offsetX,e.offsetY]);
    start=[e.offsetX,e.offsetY];drag=pointers.size>1;
  };
  canvas.onpointermove=e=>{
    const x=e.offsetX,y=e.offsetY,old=pointers.get(e.pointerId);
    if(old){
      const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)?.[1];
      if(other){
        const distance=p=>Math.hypot(p[0]-other[0],p[1]-other[1]);
        zoom(distance([x,y])/Math.max(1,distance(old)),(x+other[0])/2,(y+other[1])/2);
      }else{
        if(Math.hypot(x-start[0],y-start[1])>4) drag=true;
        if (show3D && !e.shiftKey) {
          rotation -= (x - old[0]) * .009;
          tilt = clamp(tilt + (y - old[1]) * .008, .3, 1.22);
        } else {
          const theta = show3D ? rotation : 0;
          const east = (x - old[0]) / scale;
          const south = (y - old[1]) / (show3D ? scale * Math.cos(tilt) : scale);
          cx -= Math.cos(theta) * east - Math.sin(theta) * south;
          cy -= Math.sin(theta) * east + Math.cos(theta) * south;
        }
        draw();
      }
      pointers.set(e.pointerId,[x,y]);
    }
    inspect(x,y);
  };
  canvas.onpointercancel=e=>pointers.delete(e.pointerId);
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);
    if(drag)return;
    const point = inverse(e.offsetX,e.offsetY);
    if (!point || point[0] < 0 || point[1] < 0 || point[0] >= w * mx || point[1] >= h * my) return;
    const [x,y] = point;
    inspectSnow(point);
    let hit=null,best=12/scale;
    for(const f of features.filter(visible)){
      f.xy.forEach(([a,b],i)=>{
        const [u,v]=f.xy[i+1]||[a,b],dx=u-a,dy=v-b;
        const t=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1);
        const d=Math.hypot(x-a-t*dx,y-b-t*dy);
        if(d<best){best=d;hit=f;}
      });
    }
    choose(hit);inspect(e.offsetX,e.offsetY);
  };
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.002),e.offsetX,e.offsetY);};
  canvas.onkeydown=e=>{
    if(['+','=','-'].includes(e.key)) zoom(e.key==='-'?.75:1.33);
    if(!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    const horizontal = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const vertical = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (show3D) {
      rotation += horizontal * .12;
      tilt = clamp(tilt + vertical * .075, .3, 1.22);
    } else {
      cx += horizontal * 60 / scale;
      cy += vertical * 60 / scale;
    }
    draw();
  };
  $('in').onclick=()=>zoom(1.5);$('out').onclick=()=>zoom(1/1.5);
  function toggle3D() {
    if (!renderer) {
      try {
        renderer = createTerrain3D(scene, w * mx, h * my, lo / 10, hi / 10, (x, y) => altitude([x, y]));
      } catch (error) {
        $('view-note').textContent = 'This browser could not start 3D terrain.';
        $('view-note').hidden = false;
        console.warn(error);
        return;
      }
    }
    show3D = !show3D;
    scene.hidden = !show3D;
    $('viewer').classList.toggle('is-3d', show3D);
    $('view-3d').setAttribute('aria-pressed', String(show3D));
    $('view-note').textContent = 'Drag to rotate · Shift-drag to move';
    $('view-note').hidden = !show3D;
    canvas.setAttribute('aria-label', show3D
      ? '3D terrain. Drag or use the arrow keys to turn and tilt. Press plus or minus to zoom.'
      : 'Terrain map. Drag or use the arrow keys to move. Press plus or minus to zoom.');
    home();
  }
  $('view-3d').onclick = toggle3D;
  $('home').onclick=()=>{
    selected = null;
    sampledPoint = null;
    snow.clearPoint();
    textureDirty = true;
    rotation = -.24;
    tilt = .88;
    $('search').value = '';
    home();list();detail();
  };
  $('units').onclick=()=>{metric=!metric;$('units').textContent=metric?'m / km':'ft / mi';legend();detail();snow.refreshUnits();draw();};
  $('search').oninput=list;
  $('checks').onchange=()=>{paint();choose(selected&&visible(selected)?selected:null);};
  const buttons=[...$('layers').children];
  buttons.forEach((button,i)=>button.onclick=()=>{
    layer=i;buttons.forEach(b=>b.setAttribute('aria-pressed',b===button));paint();draw();
  });
  paint();home();list();detail();
  new ResizeObserver(home).observe($('viewer'));
  if (new URLSearchParams(location.search).get('view') === '3d') toggle3D();
  snow.load();
}
