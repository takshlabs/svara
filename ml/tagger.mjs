// Only the explicit setup command in ml/README.md downloads weights or dependencies.
import { createHash } from 'node:crypto';
import { readFileSync,existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run=promisify(execFile);
const local=createRequire(import.meta.url);
const modelURL = new URL('yamnet.onnx',import.meta.url);
const MODEL_SHA='844ee869ca5426d12c6aa1876280c40099487bda74827da1ccbeeaffbe7143dd';
const rate=16000;
let ready;
export function available(){
  if(!existsSync(modelURL))return false;
  try{local.resolve('onnxruntime-node');return true}catch{return false}
}
async function load(){
  process.env.ORT_DISABLE_TELEMETRY="1"
  const ort=local('onnxruntime-node')
  const weights=readFileSync(modelURL)
  if(createHash('sha256').update(weights).digest('hex')!==MODEL_SHA)
    throw Error("Unexpected YAMNet weights. Check ml/README.md.")
  const session=await ort.InferenceSession.create(weights,{
    executionProviders:['cpu'], intraOpNumThreads:2, interOpNumThreads:1,
    graphOptimizationLevel:'all',enableCpuMemArena:true,
  })
  return {ort,session}
}
const rounded=x=>Math.round(x*1000)/1000
const numericLabels=[
  [0,'Speech'],[24,'Singing'],[25,'Choir'],[31,'Rapping'],
  [135,'Guitar'],[137,'Bass guitar'],[143,'Sitar'],[148,'Piano'],[153,'Synthesizer'],
  [156,'Percussion'],[158,'Drum machine'],[160,'Snare drum'],[165,'Tabla'],
  [167,'Hi-hat'],[179,'Orchestra'],[185,'Strings'],[191,'Flute'],[192,'Saxophone'],
  [210,'Scratching']
]
const styles=[
  [211,'Pop'],[212,'Hip hop'],[214,'Rock'],[221,'R&B'],[222,'Soul'],[223,'Reggae'],
  [227,'Funk'],[230,'Jazz'],[231,'Disco'],[232,'Classical'],[234,'Electronic'],
  [235,'House'],[236,'Techno'],[237,'Dubstep'],[238,'Drum & Bass'],[239,'Electronica'],
  [240,'Electronic dance'],[241,'Ambient'],[242,'Trance'],[252,'Afrobeat'],[257,'Bollywood']
]
const moods=[[271,'Happy'],[272,'Sad'],[273,'Tender'],[274,'Exciting'],[275,'Angry'],[276,'Scary']]

// Use a contiguous window for short tracks. Longer tracks get separate excerpts,
// including their opening and closing sections. Never concatenate PCM across cuts.
export function windows(duration){
  if(!Number.isFinite(duration)||duration<=0)throw RangeError('Use a positive track duration.')
  const span=4.335
  if(duration<=6*span)return [{start:0,end:duration}]
  return [0.035,0.23,0.42,0.59,0.77,0.955].map(x=>{
    const start=rounded((duration-span)*x)
    return {start,end:Math.min(duration,rounded(start+span))}
  })
}
async function decode(path,clips){
  const args=['-hide_banner','-nostdin','-v','error','-threads','1','-filter_complex_threads','1']
  const filters=[]
  for(const [i,clip] of clips.entries()){
    args.push('-protocol_whitelist','file','-format_whitelist','aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf',
       '-ss',String(clip.start),'-t',String(clip.end-clip.start),'-i',path)
    const length=Math.round((clip.end-clip.start)*rate)
    filters.push('['+i+':a:0]aresample=16000,aformat=sample_fmts=flt:channel_layouts=mono,apad=whole_len='+length+',atrim=end_sample='+length+',asetpts=N/SR/TB[c'+i+']')
  }
  filters.push(clips.map((_,i)=>'[c'+i+']').join('')+'concat=n='+clips.length+':v=0:a=1[combined]')
  args.push('-filter_complex',filters.join(';'),'-map','[combined]','-vn','-f','f32le','pipe:1')
  const {stdout}=await run('ffmpeg',args,{encoding:'buffer',maxBuffer:5_000_000,timeout:35000,windowsHide:true})
  // Copy so the view is aligned, and zero NaN or Infinity from a damaged float file.
  const audio=new Float32Array(stdout.length>>2)
  for(let i=0;i<audio.length;i++){const x=stdout.readFloatLE(i*4);audio[i]=Number.isFinite(x)?x:0}
  return audio
}
export async function classify(path, duration){
  if(!available())return null
  if(!isAbsolute(path))throw Error('Select a local audio file.')
  const clips=windows(duration)
  // A failed load (missing runtime, bad weights) is retried on the next call instead of cached.
  ready??=load().catch(e=>{ready=undefined;throw e})
  const {session,ort}=await ready
  const audio=await decode(path,clips)
  let offset=0
  const rows=[]
  for(const clip of clips){
    const n=Math.round((clip.end-clip.start)*rate)
    const data=audio.subarray(offset,offset+n)
    if(data.length!==n)throw Error('Incomplete audio sample')
    offset+=n
    const output=await session.run({waveform:new ort.Tensor('float32',data,[n])},['output_0'])
    const scores=output.output_0
    if(scores.dims[1]!==521)throw Error('Unexpected YAMNet label count')
    for(let i=0;i<scores.dims[0];i++){
      const start=clip.start+i*.48
      if(start>=clip.end)break
      rows.push({start,end:Math.min(start+.96,clip.end),scores:scores.data.subarray(i*521,(i+1)*521)})
    }
  }
  return summarize(rows)
}
export function summarize(rows){
 if(!rows.length)return null
 const means=new Float64Array(521)
 const sections=[]
 let vocalSum=0
 for(const {start,end,scores} of rows){
   const score=Math.max(scores[0],scores[24],scores[25],scores[27],scores[31],scores[249])
   vocalSum+=score
   if(score>=.25){
      const last=sections.at(-1)
      if(last && last.end>=start-.001){
         last.end=rounded(end)
         last.score=Math.max(last.score,rounded(score))
      }else sections.push({start:rounded(start),end:rounded(end),score:rounded(score)})
   }
   scores.forEach((v,i)=>means[i]+=v/rows.length)
 }
 function strongest(labels,min,n){
    return labels.map(([id,label])=>({label,score:rounded(means[id])})).filter(t=>t.score>=min).sort((a,b)=>b.score-a.score).slice(0,n)
 }
 const genres=strongest(styles,.04,3)
 const moodsFound=strongest(moods,.02,2)
 const tags=[...strongest(numericLabels,.05,4),...genres,...moodsFound].map(t=>t.label)
 return {model:'YAMNet',tags,vocals:rounded(vocalSum/rows.length),sections,genres,moods:moodsFound}
}
