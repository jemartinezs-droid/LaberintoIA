
// Canvas y estado
const canvas = document.getElementById('mazeCanvas');
const ctx = canvas.getContext('2d');
const overlay = document.getElementById('overlay');

let N = 16;
let cellPx = Math.floor(canvas.width / N);
let grid = makeGrid(N);
let start = {x:1,y:1};
let goal  = {x:N-2,y:N-2};

let tool = 'wall';
let drawing = false;
let editing = false;
let editRAF = null;

// Q-table: key "x,y" -> [L,R,U,D]
let Q = new Map();

// Flags
let running = false, paused = false, loopActive = false;

// Stats
let ep=0, epTotal=0, episodeSteps=0, episodeReward=0, reachedCount=0, sumSteps=0, sumReward=0;

// Params DOM
const episodesEl=document.getElementById('episodes');
const alphaEl=document.getElementById('alpha');
const gammaEl=document.getElementById('gamma');
const epsilonEl=document.getElementById('epsilon');
const epsilonMinEl=document.getElementById('epsilonMin');
const epsilonDecayEl=document.getElementById('epsilonDecay');
const maxStepsEl=document.getElementById('maxSteps');
const speedEl=document.getElementById('speed');
const speedVal=document.getElementById('speedVal');
const showPathEl=document.getElementById('showPath');
const showPolicyEl=document.getElementById('showPolicy');
const rewardWallsEl=document.getElementById('rewardWalls');

// Outputs
const epOut=document.getElementById('epOut');
const epTotalOut=document.getElementById('epTotal');
const stepsOut=document.getElementById('stepsOut');
const rewOut=document.getElementById('rewOut');
const doneOut=document.getElementById('doneOut');
const avgStepsOut=document.getElementById('avgStepsOut');
const avgRewOut=document.getElementById('avgRewOut');

// Controls
document.querySelectorAll('.tool').forEach(btn=>{
  btn.addEventListener('click',()=>{
    document.querySelectorAll('.tool').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    tool = btn.dataset.tool;
    beginEdit();
    setTimeout(endEdit,100);
  });
});
document.getElementById('gridSize').addEventListener('change',(e)=>{
  N = parseInt(e.target.value,10);
  cellPx = Math.floor(canvas.width/N);
  grid = makeGrid(N);
  start={x:1,y:1}; goal={x:N-2,y:N-2};
  resetQ(); draw();
});
document.getElementById('clearBtn').addEventListener('click',()=>{
  beginEdit(); grid = makeGrid(N); start={x:1,y:1}; goal={x:N-2,y:N-2}; scheduleDraw(); setTimeout(endEdit,120);
});
document.getElementById('loadDemoBtn').addEventListener('click',()=>{
  beginEdit(); grid = makeGrid(N);
  for(let y=2;y<N-2;y+=3){ for(let x=1;x<N-2;x++){ if(x===Math.floor(N/2)) continue; grid[y][x]=1; } }
  start={x:1,y:1}; goal={x:N-2,y:N-2}; scheduleDraw(); setTimeout(endEdit,120);
});
document.getElementById('exportMazeBtn').addEventListener('click',()=>{
  downloadJSON({N,grid,start,goal},'maze.json');
});
document.getElementById('importMaze').addEventListener('change',async(e)=>{
  beginEdit(); const f=e.target.files[0]; if(!f) return;
  const data=JSON.parse(await f.text());
  N=data.N; grid=data.grid; start=data.start; goal=data.goal;
  document.getElementById('gridSize').value=String(N);
  cellPx=Math.floor(canvas.width/N);
  resetQ(); scheduleDraw(); setTimeout(endEdit,150);
});

document.getElementById('startBtn').addEventListener('click', startTraining);
document.getElementById('pauseBtn').addEventListener('click', ()=> paused=true);
document.getElementById('resumeBtn').addEventListener('click', ()=> { if(running) paused=false; });
document.getElementById('resetBtn').addEventListener('click', ()=>{ running=false; paused=false; resetQ(); draw(); });
document.getElementById('exportQBtn').addEventListener('click', ()=>{
  const obj = Object.fromEntries(Q.entries()); downloadJSON(obj,'Qtable.json');
});
document.getElementById('importQ').addEventListener('change', async (e)=>{
  const f=e.target.files[0]; if(!f) return;
  const obj=JSON.parse(await f.text());
  Q = new Map(Object.entries(obj)); draw();
});
speedEl.addEventListener('input',()=> speedVal.textContent = speedEl.value);

// Preciso para CSS scaling y DPR
function getCellFromEvent(e){
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const clientX = (e.touches && e.touches[0]) ? e.touches[0].clientX : e.clientX;
  const clientY = (e.touches && e.touches[0]) ? e.touches[0].clientY : e.clientY;
  const cx = (clientX - rect.left) * scaleX;
  const cy = (clientY - rect.top) * scaleY;
  const x = Math.max(0, Math.min(N-1, Math.floor(cx / cellPx)));
  const y = Math.max(0, Math.min(N-1, Math.floor(cy / cellPx)));
  return {x,y};
}

// Canvas edit - soporta mouse y touch
canvas.addEventListener('mousedown',e=>{ beginEdit(); drawing=true; paint(e); });
canvas.addEventListener('mousemove',e=>{ if(drawing) paint(e); });
window.addEventListener('mouseup',()=>{ drawing=false; endEdit(); });
canvas.addEventListener('touchstart',e=>{ beginEdit(); drawing=true; paint(e); e.preventDefault(); }, {passive:false});
canvas.addEventListener('touchmove',e=>{ if(drawing) paint(e); e.preventDefault(); }, {passive:false});
canvas.addEventListener('touchend',()=>{ drawing=false; endEdit(); });

function makeGrid(n){
  const g = Array.from({length:n}, _=>Array(n).fill(0));
  for(let i=0;i<n;i++){ g[0][i]=1; g[n-1][i]=1; g[i][0]=1; g[i][n-1]=1; }
  return g;
}
function key(x,y){ return x+','+y; }
function argmax(a){ let m=-1e9, idx=[]; for(let i=0;i<a.length;i++){ if(a[i]>m){m=a[i]; idx=[i];} else if(a[i]===m){ idx.push(i);} } return idx[Math.floor(Math.random()*idx.length)]; }

function beginEdit(){ editing=true; overlay.classList.remove('hidden'); if(running && !paused) paused=true; }
function endEdit(){ editing=false; overlay.classList.add('hidden'); }
function scheduleDraw(){ if(editRAF) return; editRAF = requestAnimationFrame(()=>{ draw(); editRAF=null; }); }

function paint(e){
  const {x,y} = getCellFromEvent(e);
  if(tool==='wall'){ if((x===start.x && y===start.y)||(x===goal.x && y===goal.y)) return; if(grid[y][x]!==1){ grid[y][x]=1; scheduleDraw(); } }
  else if(tool==='erase'){ if(grid[y][x]!==0){ grid[y][x]=0; scheduleDraw(); } }
  else if(tool==='start'){ if(grid[y][x]===1) return; start={x,y}; scheduleDraw(); }
  else if(tool==='goal'){ if(grid[y][x]===1) return; goal={x,y}; scheduleDraw(); }
}

function draw(){
  ctx.fillStyle='#0c1116'; ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let y=0;y<N;y++){ for(let x=0;x<N;x++){ ctx.fillStyle = grid[y][x]? '#000' : '#16202a'; ctx.fillRect(x*cellPx,y*cellPx,cellPx-1,cellPx-1); } }
  ctx.fillStyle='orange'; ctx.fillRect(start.x*cellPx,start.y*cellPx,cellPx-1,cellPx-1);
  ctx.fillStyle='green'; ctx.fillRect(goal.x*cellPx,goal.y*cellPx,cellPx-1,cellPx-1);
  if(document.getElementById('showPolicy').checked) drawPolicy();
}
function drawPolicy(){
  ctx.save(); ctx.strokeStyle='#4c8bf5'; ctx.globalAlpha=0.9;
  for(let y=0;y<N;y++){ for(let x=0;x<N;x++){ if(grid[y][x]===1) continue;
    const qs = Q.get(key(x,y)) || [0,0,0,0]; const b = argmax(qs); drawArrow(x,y,b,qs[b]);
  }} ctx.restore();
}
function drawArrow(cx,cy,dir,val){
  const x=cx*cellPx, y=cy*cellPx, m=cellPx/2; ctx.beginPath();
  if(dir===0){ ctx.moveTo(x+m+4,y+m); ctx.lineTo(x+6,y+m); ctx.moveTo(x+6,y+m); ctx.lineTo(x+12,y+m-6); ctx.moveTo(x+6,y+m); ctx.lineTo(x+12,y+m+6); }
  else if(dir===1){ ctx.moveTo(x+m-4,y+m); ctx.lineTo(x+cellPx-6,y+m); ctx.moveTo(x+cellPx-6,y+m); ctx.lineTo(x+cellPx-12,y+m-6); ctx.moveTo(x+cellPx-6,y+m); ctx.lineTo(x+cellPx-12,y+m+6); }
  else if(dir===2){ ctx.moveTo(x+m,y+m+4); ctx.lineTo(x+m,y+6); ctx.moveTo(x+m,y+6); ctx.lineTo(x+m-6,y+12); ctx.moveTo(x+m,y+6); ctx.lineTo(x+m+6,y+12); }
  else { ctx.moveTo(x+m,y+m-4); ctx.lineTo(x+m,y+cellPx-6); ctx.moveTo(x+m,y+cellPx-6); ctx.lineTo(x+m-6,y+cellPx-12); ctx.moveTo(x+m,y+cellPx-6); ctx.lineTo(x+m+6,y+cellPx-12); }
  const w = Math.max(0.5, Math.min(3.5, Math.abs(val)/1.0)); ctx.lineWidth=w; ctx.stroke();
}

// Q-learning core
function resetQ(){ Q=new Map(); ep=0; episodeSteps=0; episodeReward=0; reachedCount=0; sumSteps=0; sumReward=0; updateStats(); }

function getQ(x,y){ const k=key(x,y); if(!Q.has(k)) Q.set(k,[0,0,0,0]); return Q.get(k); }
function isFree(x,y){ return x>=0 && y>=0 && x<N && y<N && grid[y][x]===0; }
function step(state,action){
  let {x,y}=state; let nx=x, ny=y;
  if(action===0) nx=x-1; else if(action===1) nx=x+1; else if(action===2) ny=y-1; else ny=y+1;
  if(!isFree(nx,ny)){ const r = rewardWallsEl.checked ? -1.0 : -0.05; return {state:{x,y}, reward:r, done:false}; }
  const newS={x:nx,y:ny}; let r=-0.01; let done=false;
  if(nx===goal.x && ny===goal.y){ r=1.0; done=true; }
  return {state:newS, reward:r, done};
}

let state, epsilon, alpha, gamma, maxSteps, fps;
let lastTime=0, acc=0, rafId=null;

function startTraining(){
  if(running) return;
  resetQ(); running=true; paused=false;
  epTotal=parseInt(episodesEl.value,10); alpha=parseFloat(alphaEl.value);
  gamma=parseFloat(gammaEl.value); epsilon=parseFloat(epsilonEl.value);
  const epsMin=parseFloat(epsilonMinEl.value); const epsDecay=parseFloat(epsilonDecayEl.value);
  maxSteps=parseInt(maxStepsEl.value,10); fps=parseInt(speedEl.value,10);
  epOut.textContent='0'; epTotalOut.textContent=epTotal;
  state={...start}; episodeSteps=0; episodeReward=0; lastTime=performance.now(); acc=0;
  if(!loopActive){ loopActive=true; rafId=requestAnimationFrame(frame); }
  function frame(ts){
    if(!loopActive) return;
    if(!running || paused || editing){ lastTime=ts; rafId=requestAnimationFrame(frame); return; }
    const dt=(ts-lastTime)/1000||0; lastTime=ts; acc+=dt;
    const stepInterval=1/Math.max(1,fps);
    while(acc>=stepInterval){
      const done=animateStep(epsMin,epsDecay); acc-=stepInterval; if(done) break;
    }
    draw(); if(showPathEl.checked){ ctx.fillStyle='dodgerblue'; ctx.fillRect(state.x*cellPx+4,state.y*cellPx+4,cellPx-8,cellPx-8); }
    rafId=requestAnimationFrame(frame);
  }
}

function animateStep(epsMin,epsDecay){
  const qs=getQ(state.x,state.y); let action;
  if(Math.random()<epsilon){ action=Math.floor(Math.random()*4); } else { action=argmax(qs); }
  const {state:newS, reward, done} = step(state, action);
  const nextQ = getQ(newS.x,newS.y); const maxNext = done?0:Math.max(...nextQ);
  qs[action] += alpha*(reward + gamma*maxNext - qs[action]);
  episodeReward += reward; episodeSteps += 1; state = newS;
  if(done || episodeSteps>=maxSteps){
    ep += 1; sumSteps += episodeSteps; sumReward += episodeReward;
    if(state.x===goal.x && state.y===goal.y) reachedCount += 1;
    epsilon = Math.max(epsMin, epsilon*epsDecay);
    state={...start}; episodeSteps=0; episodeReward=0; updateStats();
    if(ep>=epTotal){ running=false; return true; }
  }
  return false;
}

function updateStats(){
  epOut.textContent=String(ep);
  stepsOut.textContent=String(episodeSteps);
  rewOut.textContent=episodeReward.toFixed(3);
  doneOut.textContent=String(reachedCount);
  avgStepsOut.textContent= ep ? (sumSteps/ep).toFixed(2) : '0';
  avgRewOut.textContent= ep ? (sumReward/ep).toFixed(3) : '0';
}

function downloadJSON(obj, name){
  const blob = new Blob([JSON.stringify(obj)], {type:'application/json'});
  const url = URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url);
}

draw();
