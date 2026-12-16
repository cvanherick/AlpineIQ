const $ = id => document.getElementById(id);
const mountain = $('mountain');
const slug = new URLSearchParams(location.search).get('mountain');
if ([...mountain.options].some(o => o.value === slug)) mountain.value = slug;
mountain.onchange = () => location.assign('?mountain=' + mountain.value);
const root = mountain.value + '/';
document.title = mountain.selectedOptions[0].text + ' · AlpineIQ Terrain';
if (mountain.value !== 'palisades') {
  document.querySelector('footer a').href = mountain.value === 'sierra'
    ? 'https://www.sierraattahoe.com/' : 'https://www.mammothmountain.com/';
  document.querySelector('footer a').textContent = 'Resort site ↗';
}
const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d');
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
  const visible = f => $(f.kind).checked;
  let W,H,cx,cy,scale,base;
  const project=([x,y])=>[W/2+(x-cx)*scale,H/2+(y-cy)*scale];
  const inverse=(x,y)=>[cx+(x-W/2)/scale,cy+(y-H/2)/scale];
  function fit(points){
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const a=Math.min(...xs),b=Math.max(...xs),c=Math.min(...ys),d=Math.max(...ys);
    cx=(a+b)/2;cy=(c+d)/2;
    scale=Math.min(W*.9/Math.max(1,b-a),H*.72/Math.max(1,d-c),base*12);
  }
  function home(){
    W=canvas.clientWidth;H=canvas.clientHeight;
    const ratio=window.devicePixelRatio||1;
    canvas.width=W*ratio;canvas.height=H*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    base=Math.min(W/(w*mx),H/(h*my));
    fit(features.filter(f=>f.kind!=='peak').flatMap(f=>f.xy));
    draw();
  }
  function draw(){
    cx=clamp(cx,0,w*mx);cy=clamp(cy,0,h*my);
    ctx.clearRect(0,0,W,H);
    ctx.save();
    ctx.translate(...project([0,0]));ctx.scale(scale,scale);
    ctx.drawImage(raster,0,0,w*mx,h*my);
    ctx.lineCap=ctx.lineJoin='round';
    const active=features.filter(visible).sort((a,b)=>Number(a===selected)-Number(b===selected)||Number(a.kind==='lift')-Number(b.kind==='lift'));
    for(const f of active){
      if(f.kind==='peak') continue;
      const lift=f.kind==='lift', focus=f===selected;
      ctx.globalAlpha = focus ? 1 : selected ? 0.36 : layer ? 0.54 : 0.95;
      ctx.strokeStyle=focus?'#fff6c2':'#ffffffbf';
      ctx.lineWidth=(focus?7:lift?3.5:2.8)/scale;
      ctx.stroke(f.path);
      ctx.strokeStyle=focus?'#e65015':f.color;
      ctx.lineWidth=(focus?4:lift?2:1.55)/scale;
      if(lift) ctx.setLineDash([5/scale,3/scale]);
      ctx.stroke(f.path);ctx.setLineDash([]);
      if(lift) for(const p of [f.xy[0],f.xy.at(-1)]){
        ctx.fillStyle='#812e13';ctx.fillRect(p[0]-2/scale,p[1]-2/scale,4/scale,4/scale);
      }
    }
    ctx.restore();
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
    const used=[[0,0,250,66],[W-65,0,W,220],[0,H-70,260,H]];
    ctx.textAlign='center';ctx.lineJoin='round';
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
    const dist=[1000,500,250,100,50,25,10,5,1].find(m=>m*scale*(metric?1:.3048)<100);
    $('scale').style.width=dist*scale*(metric?1:.3048)+'px';
    $('scale').textContent=dist+(metric?' m':' ft');
    inspect(W/2,H/2);
  }
  function inspect(x,y){
    const [a,b]=inverse(x,y),i=index(a,b);
    $('cursor').textContent=a<0||b<0||a>=w*mx||b>=h*my?'Outside elevation coverage':
      elev(z[i]/10)+' · '+angle[i].toFixed(1)+'° · '+(angle[i]<1?'Flat':directions[facing[i]])+
      (W>540?'  /  '+(north-b/my*dy).toFixed(5)+', '+(west+a/mx*dx).toFixed(5):'');
  }
  function detail(){
    const box=$('detail');
    box.replaceChildren();
    if(!selected){
      box.textContent='Select a mapped segment to see its elevation profile. Drag to pan and zoom for run names.';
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
    if(f&&focus) fit(f.xy);
    detail();list();draw();
  }
  function zoom(factor,x=W/2,y=H/2){
    const [a,b]=inverse(x,y);
    scale=clamp(scale*factor,base,base*16);
    cx=a-(x-W/2)/scale;cy=b-(y-H/2)/scale;draw();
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
        cx-=(x-old[0])/scale;cy-=(y-old[1])/scale;draw();
      }
      pointers.set(e.pointerId,[x,y]);
    }
    inspect(x,y);
  };
  canvas.onpointercancel=e=>pointers.delete(e.pointerId);
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);
    if(drag)return;
    const [x,y]=inverse(e.offsetX,e.offsetY);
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
    cx+=((e.key==='ArrowRight')-(e.key==='ArrowLeft'))*60/scale;
    cy+=((e.key==='ArrowDown')-(e.key==='ArrowUp'))*60/scale;draw();
  };
  $('in').onclick=()=>zoom(1.5);$('out').onclick=()=>zoom(1/1.5);
  $('home').onclick=()=>{selected=null;$('search').value='';home();list();detail();};
  $('units').onclick=()=>{metric=!metric;$('units').textContent=metric?'m / km':'ft / mi';legend();detail();draw();};
  $('search').oninput=list;
  $('checks').onchange=()=>{paint();choose(selected&&visible(selected)?selected:null);};
  const buttons=[...$('layers').children];
  buttons.forEach((button,i)=>button.onclick=()=>{
    layer=i;buttons.forEach(b=>b.setAttribute('aria-pressed',b===button));paint();draw();
  });
  paint();home();list();detail();
  new ResizeObserver(home).observe(canvas);
}
