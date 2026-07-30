Awesome project. Here’s a tight, buildable spec for a minimal, browser-based “Slice Mode” sampler (Ableton Simpler-style) with the exact controls you asked for, plus a tiny single-file implementation you can run locally.

Product spec (MVP)

Goal

Load a local WAV/MP3, auto-detect slice points, and trigger slices from keyboard or mouse. Knobs: Sensitivity, Gate/Trigger, Mono/Through. Playback length options: to next slice or through/end-of-song.

File I/O
	•	Input: File from user (drag-and-drop or <input type="file">), formats: WAV, MP3.
	•	Decode: Web Audio AudioContext.decodeAudioData.
	•	No upload: everything runs client-side.

UI (minimal)
	•	Top bar: File loader (button + drag-drop zone), filename, sample length (mm:ss).
	•	Waveform strip with slice markers (click to audition a slice).
	•	Controls:
	•	Sensitivity (0–1): affects onset detection threshold.
	•	Gate/Trigger (toggle):
	•	Gate = play while held (keyboard/mouse), stop on release.
	•	Trigger = fire and let it play to slice boundary (or through) regardless of key up.
	•	Mono/Through (two toggles):
	•	Mono = new trigger stops currently playing voice.
	•	Through = slice continues past next marker to end of file; when off, it stops at next slice.
	•	Transport (optional): Tempo numeric (for future quantize), Stop All button.
	•	Mapping: computer keys row (A S D F ...) map to consecutive slices; clickable markers too.

Slice detection (simple & fast)
	•	Preprocess mono signal: if stereo, average channels.
	•	Compute short-window RMS (e.g., 1024 samples @ 44.1kHz ≈ 23ms) with hop 512.
	•	High-pass via simple first-order differentiator on the RMS (detect transients).
	•	Adaptive threshold = mean + k * std where k is derived from Sensitivity (lower k = higher sensitivity).
	•	Debounce: minimum slice distance (e.g., 70–120ms) to avoid clutter.
	•	Convert frame indices → seconds; store as slices=[t0=0,t1,...,tN].

(This keeps it dependency-free and good enough for drum-ish material. You can swap in spectral flux later if needed.)

Playback engine
	•	On trigger: create AudioBufferSourceNode → GainNode → destination.
	•	Start offset = selected slice time.
	•	Stop time:
	•	If Through=on → stop at end of buffer (or when Gate released if Gate mode).
	•	Else → stop at next slice time (or Gate release, whichever is earlier in Gate mode).
	•	Mono: stop any existing playing source before starting the new one.
	•	Gain envelope: optional 2–5ms fade in/out to avoid clicks.

State model

{
  ctx: AudioContext,
  buffer: AudioBuffer|null,
  mono: boolean, through: boolean, gate: boolean,
  sensitivity: number, // 0..1
  slices: number[], // seconds
  playing: Map<key, {src:AudioBufferSourceNode, gain:GainNode, sliceIdx:number}>
}

Input handling
	•	Keyboard down → trigger slice; key up → if Gate, stop voice.
	•	Mouse down on marker → same as above; mouse up → gate stop.
	•	Prevent repeat while key is held (track pressed set).

Edge cases
	•	Very quiet audio: fallback to 1–4 slices (start, 25%, 50%, 75%).
	•	Very sensitive threshold: clamp to max 128 slices for performance.
	•	Changing sensitivity after load recomputes slices live.

Performance
	•	Slice detection in ~1–10ms for <5min files on modern machines (simple RMS approach).
	•	Avoid drawing full waveform initially; draw a coarse outline with decimated peaks for speed.

⸻

Minimal single-file implementation (drop-in)

Save as slice-sampler.html and open in a browser. No deps. (Code is compact per your preference.)

<!doctype html><html><head><meta charset="utf-8"/>
<title>Minimal Slice Sampler</title>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>
body{font:14px system-ui,Segoe UI,Roboto,Helvetica,Arial;margin:20px;color:#111}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
label{display:flex;align-items:center;gap:6px}
#drop{border:2px dashed #888;padding:18px;border-radius:10px;min-width:240px}
#wave{width:100%;height:120px;border:1px solid #ccc;border-radius:8px;cursor:pointer}
.btn{padding:6px 10px;border:1px solid #aaa;border-radius:8px;background:#f8f8f8}
.toggle input{display:none}.toggle span{padding:6px 10px;border:1px solid #aaa;border-radius:8px;background:#fff}
.toggle input:checked+span{background:#111;color:#fff;border-color:#111}
small{opacity:.7}
</style></head><body>
<div class="row">
  <div id="drop">Drop WAV/MP3 here or <input id="file" type="file" accept=".wav,.mp3"/></div>
  <div id="meta"><small>No file</small></div>
</div>
<canvas id="wave"></canvas>
<div class="row">
  <label>Sensitivity <input id="sens" type="range" min="0" max="1" step="0.01" value="0.5"></label>
  <label class="toggle"> <input id="gate" type="checkbox"><span>Gate</span></label>
  <label class="toggle"> <input id="mono" type="checkbox" checked><span>Mono</span></label>
  <label class="toggle"> <input id="through" type="checkbox"><span>Through</span></label>
  <button class="btn" id="stopAll">Stop All</button>
</div>
<div class="row"><small>Keys A S D F G H J K … trigger slices. Click markers to play.</small></div>

<script>
(() => {
const el={file:qs("#file"),drop:qs("#drop"),meta:qs("#meta"),wave:qs("#wave"),
          sens:qs("#sens"),gate:qs("#gate"),mono:qs("#mono"),through:qs("#through"),stopAll:qs("#stopAll")};
const state={ctx:null,buf:null,slices:[],gate:false,mono:true,through:false,sensitivity:.5,
             playing:new Map(), keyHeld:new Set(), lastDown:0};
const keyMap="asdfghjkl;']\\zxcvbnm,./".split(""); // simple mapping

function qs(s){return document.querySelector(s)}
function fmt(t){let m=Math.floor(t/60),s=Math.floor(t%60);return `${m}:${String(s).padStart(2,"0")}`}
function ensureCtx(){return state.ctx||(state.ctx=new (window.AudioContext||window.webkitAudioContext)())}
function readFile(f){return new Promise(r=>{const fr=new FileReader();fr.onload=()=>r(fr.result);fr.readAsArrayBuffer(f)})}

el.drop.ondragover=e=>{e.preventDefault();el.drop.style.background="#f0f0f0"}
el.drop.ondragleave=()=>{el.drop.style.background=""}
el.drop.ondrop=async e=>{e.preventDefault();el.drop.style.background=""; if(e.dataTransfer.files[0]) load(e.dataTransfer.files[0])}
el.file.onchange=e=>{if(e.target.files[0]) load(e.target.files[0])}

async function load(file){
  const ctx=ensureCtx(), arr=await readFile(file), buf=await ctx.decodeAudioData(arr);
  state.buf=buf; el.meta.innerHTML=`<b>${file.name}</b> — ${buf.numberOfChannels}ch, ${fmt(buf.duration)}`;
  computeSlices(); drawWave();
}

function monoMix(buf){const n=buf.length, ch=buf.numberOfChannels, sr=buf.sampleRate;
  if(ch===1) return buf.getChannelData(0);
  const out=new Float32Array(n); for(let c=0;c<ch;c++){const d=buf.getChannelData(c);for(let i=0;i<n;i++) out[i]+=d[i]/ch}
  return out
}

function computeSlices(){
  if(!state.buf){state.slices=[];return}
  const sr=state.buf.sampleRate, x=monoMix(state.buf), N=x.length, win=1024, hop=512;
  // RMS
  const rms=[]; let acc=0, w=0;
  for(let i=0;i<N;i++){
    acc+=x[i]*x[i]; w++;
    if(w===win){rms.push(Math.sqrt(acc/w)); acc=0; w=0; i-=win-hop}
  }
  // diff (high-pass-ish)
  const diff=new Float32Array(rms.length); for(let i=1;i<rms.length;i++) diff[i]=Math.max(0, rms[i]-rms[i-1]);
  // threshold
  let m=0; for(const v of diff)m+=v; m/=diff.length||1; let sd=0; for(const v of diff){const d=v-m; sd+=d*d} sd=Math.sqrt(sd/(diff.length||1));
  const k=1.8-(state.sensitivity*1.5); const th=m+k*sd;
  const minDist=Math.round((sr*0.09)/hop); // ~90ms
  const idxs=[]; let last=-9999;
  for(let i=1;i<diff.length;i++){ if(diff[i]>th && i-last>minDist){ idxs.push(i); last=i; } }
  // always include 0
  const times=[0]; for(const id of idxs) times.push((id*hop)/sr);
  // limit slices
  if(times.length>128){times.length=128}
  state.slices=times;
  drawWave();
}

function drawWave(){
  const c=el.wave, d=c.getContext("2d"); c.width=c.clientWidth; c.height=c.clientHeight;
  d.clearRect(0,0,c.width,c.height); d.fillStyle="#eee"; d.fillRect(0,0,c.width,c.height);
  if(!state.buf) return;
  // quick waveform (decimated)
  const x=monoMix(state.buf), step=Math.ceil(x.length/c.width), mid=c.height/2;
  d.beginPath(); d.moveTo(0,mid);
  for(let i=0;i<c.width;i++){let s=i*step, e=Math.min(s+step,x.length), lo=1, hi=-1;
    for(let j=s;j<e;j++){const v=x[j]; if(v<lo)lo=v; if(v>hi)hi=v}
    d.lineTo(i, mid-hi*mid); d.lineTo(i, mid-lo*mid);
  }
  d.strokeStyle="#bbb"; d.stroke();
  // slices
  d.strokeStyle="#e11"; d.lineWidth=1;
  for(const t of state.slices){const xpx=t/state.buf.duration*c.width; d.beginPath(); d.moveTo(xpx,0); d.lineTo(xpx,c.height); d.stroke()}
}

el.sens.oninput=e=>{state.sensitivity=parseFloat(e.target.value); computeSlices()}
el.gate.onchange=e=>{state.gate=e.target.checked}
el.mono.onchange=e=>{state.mono=e.target.checked}
el.through.onchange=e=>{state.through=e.target.checked}
el.stopAll.onclick=()=>stopAll();

function stopAll(){ for(const [,p] of state.playing){try{p.src.stop()}catch{} p.gain.gain.cancelScheduledValues(state.ctx.currentTime); } state.playing.clear() }

function timeToNextSlice(t){
  const s=state.slices; for(let i=0;i<s.length;i++) if(s[i]>t+1e-6) return s[i]; return state.buf.duration
}

function triggerSlice(idx){
  if(!state.buf) return;
  const ctx=ensureCtx(), startT=state.slices[Math.max(0,Math.min(idx,state.slices.length-1))];
  if(state.mono) stopAll();
  const src=ctx.createBufferSource(); src.buffer=state.buf;
  const g=ctx.createGain(); g.gain.setValueAtTime(0,ctx.currentTime); g.gain.linearRampToValueAtTime(1,ctx.currentTime+0.005);
  src.connect(g).connect(ctx.destination);
  const endT = state.through ? state.buf.duration : timeToNextSlice(startT);
  src.start(0, startT);
  // schedule stop if Trigger or Through=false
  if(!state.gate){ // Trigger
    const dur=endT-startT; src.stop(ctx.currentTime+Math.max(0.001,dur));
  }
  const key="mouse-"+idx+"-"+Math.random().toString(36).slice(2);
  state.playing.set(key,{src, gain:g, sliceIdx:idx});
  src.onended=()=>state.playing.delete(key);
  return {key,src,g};
}

function stopKeyVoices(matchFn){
  for(const [k,p] of Array.from(state.playing)){
    if(matchFn(p)){ try{p.src.stop()}catch{} state.playing.delete(k) }
  }
}

// canvas click → nearest slice
el.wave.addEventListener("mousedown", e=>{
  if(!state.buf) return;
  const r=el.wave.getBoundingClientRect(), x=(e.clientX-r.left)/r.width, t=x*state.buf.duration;
  let best=0, bd=1e9; state.slices.forEach((s,i)=>{const d=Math.abs(s-t); if(d<bd){bd=d; best=i}});
  const voice=triggerSlice(best);
  const up=()=>{ if(state.gate&&voice){try{voice.src.stop()}catch{} } window.removeEventListener("mouseup",up) };
  window.addEventListener("mouseup",up);
});

// keyboard map
window.addEventListener("keydown", e=>{
  if(e.repeat) return; const i=keyMap.indexOf(e.key.toLowerCase()); if(i<0) return;
  state.keyHeld.add(e.key); const v=triggerSlice(i);
  if(state.gate && v){ /* stop on keyup */ }
});
window.addEventListener("keyup", e=>{
  const i=keyMap.indexOf(e.key.toLowerCase()); if(i<0) return;
  state.keyHeld.delete(e.key);
  if(state.gate){ stopKeyVoices(p=>p.sliceIdx===i) }
});

// resize redraw
addEventListener("resize", ()=>drawWave());
})();
</script>
</body></html>

How to use
	1.	Save as slice-sampler.html, open in Chrome/Safari.
	2.	Drag a WAV/MP3 onto the drop zone.
	3.	Adjust Sensitivity to get useful slice markers.
	4.	Toggle Gate, Mono, Through as desired.
	5.	Press A S D F … or click markers to play.

Next tiny upgrades (still minimal)
	•	Add a micro crossfade (2–5ms) at slice boundaries for “Through” to reduce clicks.
	•	Optional Quantize toggle (e.g., to 1/16 @ tempo) using ctx.currentTime scheduling.
	•	Display current slice index during playback.

If you want, I can refactor this into a React + Tailwind single-file component, or wire MIDI input (Web MIDI) while keeping it lean.
