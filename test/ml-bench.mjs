import {classify} from '../ml/tagger.mjs'
import {execFileSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {resolve} from 'node:path'
const parent=resolve(process.env.HOME,'Documents/TKZ-Main/TKZ-downloads')
const tracks=readdirSync(parent,{recursive:true}).filter(p=>p.endsWith('.flac')).map(p=>resolve(parent,p))
const count=Number(process.argv[2]||12)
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
console.log('Mean milliseconds',Math.round(total/count),'Estimated minutes',Math.round(total/count*1419/60000))
