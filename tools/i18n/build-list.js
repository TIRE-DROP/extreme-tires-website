const fs=require('fs');const en=require('./keys-en.json'),js=require('./keys-js.json'),ex=require('./ex.json');
const legal=new Set(ex.legal);const out={};
const PAT=[/^Mobile tire service in .+/,/ logo$/,/View details$/,/ wheels$/,/ tires$/,/^Show photo/];
const strip=k=>k.replace(/<\/?[a-z]\/?>/g,'');
let d={};const drop=(k,w)=>{d[w]=(d[w]||0)+1};
for(const [k,v] of Object.entries(en)){const s=strip(k);
 if(['blog','search'].includes(v.p)&&k.length>45){drop(k,'blog');continue}
 if(['blog','search'].includes(v.p)&&/^<a>|Tires|Tire /.test(k)){drop(k,'blog');continue}
 if(legal.has(k)||legal.has(s)||[...legal].some(l=>l.length>60&&s.includes(l))){drop(k,'legal');continue}
 if(/(opens Instagram)|#\w+ #|follow @/.test(k)){drop(k,'ig');continue}
 if(/^By checking this box/.test(s)||/Reply (<.>)?STOP/.test(k)&&k.length>150){drop(k,'consent');continue}
 if(/View details$|^Mobile tire service in [A-Z]| logo$|^Show photo| by .* on Google$/.test(k)){drop(k,'pattern');continue}
 if(/ wheels$| tires$/.test(k)&&k.split(' ').length<5&&/^[A-Z]/.test(k)&&!/^(New|All|Shop|Find|Your|Custom|My|Used|Buy|Sell|See|Browse)/.test(k)){drop(k,'pattern');continue}
 out[k]=v.ex}
for(const [k,v] of Object.entries(js)){if(/^(ets-|Key[A-Z]|Arrow)|=|\[|^use strict/.test(k)||k.length<4||/\b(movil|servicio|llamar|numero|flota)\b/.test(k)){drop(k,'js');continue}out[k]=v}
console.log(d,Object.keys(out).length,Object.keys(out).join('').length);
fs.writeFileSync('cand.json',JSON.stringify(out,null,0));
// single/two word caps candidates for name filtering
const short=Object.keys(out).filter(k=>k.length<26&&/^[A-Z]/.test(k));console.log(short.length);console.log(short.join(' | '));
