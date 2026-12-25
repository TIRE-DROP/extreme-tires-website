const fs=require('fs');const rd=f=>new Map(fs.readFileSync(f,'utf8').split('\n').filter(Boolean).map(l=>{const i=l.indexOf('|');return[l.slice(0,i),l.slice(i+1)]}));
const a=rd(process.argv[2]),b=rd(process.argv[3]);let bad=0;const T=s=>(s.match(/\{\d+\}|<\/?[a-z]\/?>/g)||[]).sort().join(' ');
const nest=s=>{const st=[];for(const m of s.matchAll(/<(\/?)([a-z])(\/?)>/g)){if(m[3])continue;if(!m[1])st.push(m[2]);else if(st.pop()!==m[2])return false}return !st.length};
for(const[k,v]of b){if(!a.has(k)){console.log('unknown id',k);bad++;continue}const e=a.get(k);if(T(e)!==T(v)||!nest(v)){console.log('TAGS/NUMBERS',k,'\n  EN',e,'\n  TR',v);bad++}if(v.includes('|')&&!e.includes('|')){console.log('PIPE',k);bad++}if(!v.trim()){console.log('EMPTY',k);bad++}}
const miss=[...a].filter(([k,v])=>!b.has(k)&&v.split(' ').length>5);console.log('ok',b.size,'of',a.size,'problems',bad,'| long lines not translated:',miss.length);miss.slice(0,40).forEach(m=>console.log('  SKIPPED',m[0],m[1].slice(0,90)));
