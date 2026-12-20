import {classify} from '../ml/tagger.mjs'
import {execFileSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {resolve} from 'node:path'
const [folder, limit] = process.argv.slice(2)
if (!folder) throw Error("Supply a folder with FLAC files.")
const parent = resolve(folder)
const tracks=readdirSync(parent,{recursive:true}).filter(p=>p.endsWith('.flac')).map(p=>resolve(parent,p))
const count=Math.min(tracks.length, Number(limit || 12))
if (!Number.isInteger(count) || count < 1) throw Error("Select at least one FLAC file.")
const step=Math.floor(tracks.length/count)
let total=0
for(let i=0;i<count;i++){
 const file=tracks[step*i]
 const duration=Number(execFileSync('ffprobe',['-loglevel','error','-of','csv=p=0','-show_entries','format=duration',file]))
 const begin=performance.now()
 const result=await classify(file,duration)
 const elapsed=Math.round(performance.now()-begin);total+=elapsed
 console.log(i,elapsed,result.tags,result.genres.map(s=>s.score),result.vocals,result.sections.length)
}
console.log('Mean milliseconds',Math.round(total/count),'Estimated minutes',Math.round(total/count*tracks.length/60000))
