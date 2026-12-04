/* Interactive orthographic 3D workspace. World coordinates match the RF model. */
(() => {
  const page = T.find(p => p.t === 'Конструктор антенн');
  const originalHTML = page.h;
  const originalCalc = page.c;
  let canvas, context, selected = -1, mode = 'select', ghost = null, gesture = null;
  let yaw = -.65, elevation = .65, scale = 22, center = [0, 0, 0];
  let history = [], future = [], previous = '', frame = 0;
  let placement = null, placementFrame = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const clone = value => JSON.parse(JSON.stringify(value));
  const snapshot = () => JSON.stringify(readEls());

  page.d = 'Размещайте элементы на сетке и собирайте антенну в 3D. Выберите элемент, чтобы переместить его или настроить координаты, амплитуду и фазу.';
  page.h = () => {
    const html = originalHTML();
    selected = -1;
    history = []; future = []; previous = '';
    const split = html.indexOf('<div id="els">');
    const settings = html.slice(0, split);
    const elements = html.slice(split, html.indexOf('<p><button class="btn red"', split));
    placement = null;
    return `<div class="studio-layout"><section class="studio" aria-label="3D-конструктор антенны">
      <header class="studio-header"><div><span class="studio-signal" aria-hidden="true"></span><h2>Рабочая сцена</h2></div><span id="studio-wave" class="studio-wave"></span></header>
      <div class="studio-toolbar">
        <button class="btn" data-tool="select" aria-pressed="true">↖ Выбрать</button>
        <button class="btn" data-tool="add" aria-pressed="false">＋ Установить</button>
        <select id="studio-type" aria-label="Тип устанавливаемого элемента">${TY.map(([v,t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        <div class="studio-field"><label for="studio-height">Высота, м</label><input id="studio-height" type="number" value="0" step="0.5"></div>
        <div class="studio-field"><label for="studio-snap">Шаг, м</label><select id="studio-snap"><option value="0.5">0,5</option><option value="1">1</option><option value="0.1">0,1</option><option value="0">Свободно</option></select></div>
        <span class="spacer"></span>
        <button class="btn" id="studio-fit" title="Показать всю антенну">Вписать</button>
        <button class="btn" id="studio-top">Сверху</button>
        <button class="btn" id="studio-orbit">3D</button>
      </div>
      <div class="studio-stage"><canvas tabindex="0" aria-label="Сцена антенны. Клик для установки, перетаскивание для перемещения, правая кнопка для поворота камеры."></canvas>
        <div class="studio-overlay" id="studio-view" aria-hidden="true">3D · X / Y / Z</div></div>
      <div class="studio-status"><span id="studio-message" role="status" aria-live="polite"></span><span id="studio-position"></span></div>
      <div class="studio-toolbar">
        <button class="btn" id="studio-undo" aria-label="Отменить действие">↶ Отменить</button>
        <button class="btn" id="studio-redo" aria-label="Повторить действие">↷ Повторить</button>
        <span class="spacer"></span><button class="btn" id="studio-copy">Дублировать</button><button class="btn" id="studio-delete">Удалить выбранный</button>
      </div><div class="studio-help">Клик — выбор или установка · перетаскивание элемента — перемещение · правая кнопка / Alt + перетаскивание — обзор · колесо — масштаб · Esc — выбор · Delete — удалить</div>
      </section><section class="studio-settings" aria-labelledby="studio-settings-heading"><h2 id="studio-settings-heading">Параметры антенны</h2>${settings}<div id="studio-coordinates" class="studio-coordinates" hidden></div></section></div>
      <details><summary>Точные параметры элементов</summary>${elements}</details><div id="out"></div>`;
  };

  function record() {
    const current = snapshot();
    if (previous && current !== previous) {
      history.push(previous);
      if (history.length > 60) history.shift();
      future = [];
    }
    previous = current;
  }
  function updateRows(elements) {
    EL = elements;
    $('els').innerHTML = rowsHTML();
    $('g_p').value = '0';
    page.c();
  }
  function status(message) {
    const active = readEls()[selected];
    if (mode === 'select' && active) {
      $('studio-type').value = active.t;
      $('studio-height').value = active.z;
    }
    $('studio-message').textContent = message || (mode === 'add' ? 'Кликните по сетке, чтобы установить элемент' : selected < 0 ? 'Выберите элемент в сцене' : `Выбран элемент ${selected + 1} · перетащите для перемещения`);
    $('studio-position').textContent = `${readEls().length} / 8 элементов`;
    const coordinatePanel = $('studio-coordinates');
    coordinatePanel.hidden = !active;
    if (active) coordinatePanel.textContent = `X ${sig(active.x)} · Y ${sig(active.y)} · Z ${sig(active.z)} м`;
    const frequency = n('g_f');
    $('studio-wave').textContent = frequency > 0 && Number.isFinite(frequency) ? `λ ${sig(299.792458 / frequency)} м` : '';
    $('studio-undo').disabled = !history.length;
    $('studio-redo').disabled = !future.length;
    $('studio-copy').disabled = selected < 0 || readEls().length >= 8;
    $('studio-delete').disabled = selected < 0;
  }
  function setMode(value) {
    mode = value; ghost = null;
    document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === mode));
    canvas.style.cursor = mode === 'add' ? 'crosshair' : 'grab';
    status(); draw();
  }
  function basis() {
    return {right: [Math.cos(yaw), -Math.sin(yaw), 0], up: [Math.sin(yaw)*Math.sin(elevation), Math.cos(yaw)*Math.sin(elevation), Math.cos(elevation)]};
  }
  function project(p) {
    const {right, up} = basis(), q = p.map((v,i) => v-center[i]);
    return [canvas.clientWidth/2 + scale*q.reduce((s,v,i) => s+v*right[i],0), canvas.clientHeight/2 - scale*q.reduce((s,v,i) => s+v*up[i],0)];
  }
  function unproject(x,y,z) {
    const {right:r,up:u} = basis(), a=(x-canvas.clientWidth/2)/scale, b=-(y-canvas.clientHeight/2)/scale-u[2]*(z-center[2]);
    const det=r[0]*u[1]-r[1]*u[0];
    return [center[0]+(a*u[1]-r[1]*b)/det, center[1]+(r[0]*b-a*u[0])/det,z];
  }
  function snapped(p) {
    const step = +$('studio-snap').value;
    return p.map(v => rd(step ? Math.round(v/step)*step : v));
  }
  function length() { const f=n('g_f'); return f>0 ? 149.896229/f : 10; }
  function endpoints(e) {
    const axis=AX[e.t], half=length()/2;
    return [-1,1].map(s => [e.x+axis[0]*half*s,e.y+axis[1]*half*s,e.z+axis[2]*half*s]);
  }
  function line(a,b,color,width=1,dash=[]) {
    const p=project(a),q=project(b);
    context.beginPath(); context.setLineDash(dash); context.strokeStyle=color; context.lineWidth=width;
    context.moveTo(...p); context.lineTo(...q); context.stroke(); context.setLineDash([]);
  }
  function element(e,index,preview=false) {
    const pos=[e.x,e.y,e.z],p=project(pos), ends=endpoints(e), active=index===selected&&!preview;
    line([e.x,e.y,0],pos,'#626262',1,[4,5]);
    if(active)line(...ends,'rgba(255, 54, 74, .22)',14);
    line(...ends,preview?'#ff92a0':active?'#ff465b':'#f5f5f5',active?5:3,preview?[7,5]:[]);
    context.beginPath(); context.arc(...p,active?7:5,0,Math.PI*2); context.fillStyle=preview?'#ff92a0':'#ff465b';context.fill();
    context.fillStyle=preview?'#ffb3bb':'#f5f5f5';context.font='12px Segoe UI';
    context.fillText(preview?'Установить':String(index+1),p[0]+12,p[1]-12);
  }
  function draw() {
    cancelAnimationFrame(placementFrame);
    if (!canvas?.isConnected) return;
    const dpr=Math.min(devicePixelRatio||1,2),w=canvas.clientWidth,h=canvas.clientHeight;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    context.setTransform(dpr,0,0,dpr,0,0);context.clearRect(0,0,w,h);
    const glow=context.createRadialGradient(w*.5,h*.45,0,w*.5,h*.45,Math.max(w,h)*.65);
    glow.addColorStop(0,'#1b1113');glow.addColorStop(1,'#0c0c0d');
    context.fillStyle=glow;context.fillRect(0,0,w,h);
    const step=Math.pow(10,Math.floor(Math.log10(45/scale))),extent=Math.ceil(Math.max(w,h)/scale/step)*step;
    for(let i=-Math.round(extent/step);i<=Math.round(extent/step);i++){
      const v=i*step,color=i%5===0?'#424042':'#282628';
      line([v,-extent,0],[v,extent,0],color);line([-extent,v,0],[extent,v,0],color);
    }
    line([-extent,0,0],[extent,0,0],'#a63242');line([0,-extent,0],[0,extent,0],'#777479');line([0,0,0],[0,0,length()],'#aaa7aa',1,[4,4]);
    context.font='12px Segoe UI';
    [[extent*.6,0,0,'X','#ff7383'],[0,extent*.6,0,'Y','#d0ccd0'],[0,0,length(),'Z','#d0ccd0']].forEach(([x,y,z,t,c])=>{const p=project([x,y,z]);context.fillStyle=c;context.fillText(t,p[0]+6,p[1]-6);});
    const elements=readEls();
    // Draw distant elements first for consistent selection cues in the orthographic view.
    elements.map((e,i)=>({e,i,depth:e.x*Math.sin(yaw)+e.y*Math.cos(yaw)})).sort((a,b)=>a.depth-b.depth).forEach(({e,i})=>element(e,i));
    if(ghost)element(ghost,-1,true);
    if (placement) {
      const progress = (performance.now() - placement.time) / 420;
      if (progress >= 1 || reducedMotion.matches) placement = null;
      else {
        const [x,y] = project(placement.position);
        context.beginPath();
        context.arc(x,y,7 + 34 * progress,0,Math.PI * 2);
        context.strokeStyle = `rgba(255, 70, 91, ${1 - progress})`;
        context.lineWidth = 2;
        context.stroke();
        placementFrame = requestAnimationFrame(draw);
      }
    }
    context.fillStyle='#a5a0a4';context.fillText(`Сетка ${sig(step)} м`,20,h-18);
  }
  function hit(x,y) {
    let best=-1,distance=14;
    readEls().forEach((e,i)=>{
      const [a,b]=endpoints(e).map(project), dx=b[0]-a[0],dy=b[1]-a[1];
      const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));
      const d=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);
      if(d<distance){best=i;distance=d;}
    });return best;
  }
  function fit() {
    const elements=readEls(), points=elements.flatMap(e => [...endpoints(e), [e.x,e.y,0]]);
    if(!points.length)points.push([-5,-5,0],[5,5,5]);
    center=[0,1,2].map(i=>(Math.min(...points.map(p=>p[i]))+Math.max(...points.map(p=>p[i])))/2);
    scale=1;
    const projected=points.map(project),xs=projected.map(p=>p[0]),ys=projected.map(p=>p[1]);
    scale=Math.max(.02,Math.min(300,(canvas.clientWidth-120)/Math.max(4,Math.max(...xs)-Math.min(...xs)),(canvas.clientHeight-120)/Math.max(4,Math.max(...ys)-Math.min(...ys))));
    draw();
  }
  function remove() {
    if(selected<0)return;
    const elements=readEls();elements.splice(selected,1);selected=-1;updateRows(elements);
  }
  function undo(redo=false) {
    const source=redo?future:history,target=redo?history:future;
    if(!source.length)return;
    target.push(snapshot());previous=source.pop();selected=-1;updateRows(JSON.parse(previous));
  }
  function install() {
    canvas=document.querySelector('.studio canvas');context=canvas.getContext('2d');
    const resize=new ResizeObserver(()=>draw());resize.observe(canvas);
    // The page is rebuilt when switching tabs, so disconnect the old observer.
    canvas._disconnect=()=>resize.disconnect();
    document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setMode(b.dataset.tool));
    $('studio-fit').onclick=fit;
    $('studio-top').onclick=()=>{elevation=Math.PI/2;yaw=0;$('studio-view').textContent='Сверху · X / Y';draw();};
    $('studio-orbit').onclick=()=>{yaw=-.65;elevation=.65;$('studio-view').textContent='3D · X / Y / Z';draw();};
    $('studio-undo').onclick=()=>undo();$('studio-redo').onclick=()=>undo(true);
    $('studio-delete').onclick=remove;
    $('els').addEventListener('click', event => {
      if (!event.target.closest('button')) return;
      selected = -1;
      page.c();
    });
    ['studio-height','studio-type'].forEach(id => {
      $(id).addEventListener('input', event => {
        event.stopPropagation();
        if (mode !== 'select' || selected < 0) return;
        const elements = readEls();
        const height = +$('studio-height').value;
        if (!Number.isFinite(height)) return;
        elements[selected].t = $('studio-type').value;
        elements[selected].z = height;
        updateRows(elements);
      });
    });
    $('studio-copy').onclick=()=>{
      const elements=readEls();if(selected<0||elements.length>=8)return;
      const e=clone(elements[selected]);e.x=rd(e.x+(+$('studio-snap').value||.5));elements.push(e);selected=elements.length-1;updateRows(elements);
    };
    const point=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
    canvas.oncontextmenu=e=>e.preventDefault();
    canvas.onpointerdown=e=>{
      if(e.button!==0&&e.button!==2)return;
      canvas.focus({preventScroll:true});const [x,y]=point(e);canvas.setPointerCapture(e.pointerId);
      if(e.button===2||e.altKey){gesture={kind:'orbit',x,y,yaw,elevation};return;}
      if(mode==='add'){
        const elements=readEls(),z=+$('studio-height').value;
        if(elements.length>=8){status('Достигнут лимит — 8 элементов');return;}
        if(!Number.isFinite(z)){status('Введите конечную высоту установки');return;}
        const [px,py]=snapped(unproject(x,y,z));
        ghost = null;
        placement = {position:[px,py,z],time:performance.now()};
        elements.push({t:$('studio-type').value,x:px,y:py,z,a:1,ph:0});selected=elements.length-1;updateRows(elements);return;
      }
      selected=hit(x,y);status();draw();
      if(selected>=0){const elements=readEls(),e=elements[selected];gesture={kind:'move',x,y,start:unproject(x,y,e.z),element:clone(e),elements};}
      else gesture={kind:'orbit',x,y,yaw,elevation};
    };
    canvas.onpointermove=e=>{
      const [x,y]=point(e);
      if(gesture?.kind==='orbit'){yaw=gesture.yaw+(x-gesture.x)*.008;elevation=Math.max(.15,Math.min(Math.PI/2,gesture.elevation+(y-gesture.y)*.008));$('studio-view').textContent=elevation===Math.PI/2?'Сверху · X / Y':'3D · X / Y / Z';draw();return;}
      if(gesture?.kind==='move'){
        const p=unproject(x,y,gesture.element.z), q=snapped([gesture.element.x+p[0]-gesture.start[0],gesture.element.y+p[1]-gesture.start[1],gesture.element.z]);
        const elements=clone(gesture.elements);Object.assign(elements[selected],{x:q[0],y:q[1]});
        EL=elements;$('els').innerHTML=rowsHTML();draw();return;
      }
      if(mode==='add'){
        const z=+$('studio-height').value;
        if(!Number.isFinite(z))return;
        const [px,py]=snapped(unproject(x,y,z));ghost={t:$('studio-type').value,x:px,y:py,z,a:1,ph:0};draw();
      }
    };
    const finish=()=>{if(gesture?.kind==='move'){ $('g_p').value='0';page.c(); } gesture=null;};
    canvas.onpointerup=finish;canvas.onpointercancel=finish;
    canvas.onlostpointercapture=finish;
    canvas.onpointerleave=()=>{ghost=null;draw();};
    canvas.addEventListener('wheel',e=>{e.preventDefault();scale=Math.max(.02,Math.min(600,scale*Math.exp(-e.deltaY*.001)));draw();},{passive:false});
    canvas.onkeydown=e=>{
      if(e.key==='Escape'){setMode('select');return;}
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove();}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo(e.shiftKey);}
    };
    mode='select';fit();
  }
  page.c=()=>{
    originalCalc();
    const next=document.querySelector('.studio canvas');
    if(!next)return;
    EL = readEls();
    if(canvas!==next){canvas?._disconnect?.();install();}
    if(selected>=readEls().length)selected=-1;
    record();status();
    document.querySelectorAll('.erow:not(.hd)').forEach((row,i)=>row.classList.toggle('selected',i===selected));
    cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);
  };
})();
