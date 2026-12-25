/* Builds site/i18n/{ht,pt,fr,es}.js. Run: node tools/i18n/build.js */
process.chdir(__dirname);const OUT='../../site/i18n';const fs=require('fs');const L=require('./list.json');
const P={
ht:[['*. View details','*. Wè detay yo'],['Mobile tire service in *','Sèvis kawotchou mobil nan *'],['* logo','Logo *'],['* tires','Kawotchou *'],['* wheels','Jant *'],['Show photo *','Montre foto *'],['Tires and Mobile Tire Service in *','Kawotchou ak sèvis kawotchou mobil nan *']],
pt:[['*. View details','*. Ver detalhes'],['Mobile tire service in *','Serviço móvel de pneus em *'],['* logo','Logo *'],['* tires','Pneus *'],['* wheels','Rodas *'],['Show photo *','Mostrar foto *']],
fr:[['*. View details','*. Voir les détails'],['Mobile tire service in *','Service mobile de pneus à *'],['* logo','Logo *'],['* tires','Pneus *'],['* wheels','Jantes *'],['Show photo *','Afficher la photo *']],
es:[['*. View details','*. Ver detalles'],['Mobile tire service in *','Servicio móvil de gomas en *'],['* logo','Logo de *'],['* tires','Gomas *'],['* wheels','Rines *'],['Show photo *','Mostrar foto *']]};
const h=s=>{let x=2166136261;for(let i=0;i<s.length;i++){x^=s.charCodeAt(i);x=Math.imul(x,16777619)}return (x>>>0).toString(36)};
const seen={};L.forEach(k=>{const v=h(k);if(seen[v]&&seen[v]!==k)throw 'collision '+k+' / '+seen[v];seen[v]=k});
const DROP=/^Dev note|^Note for the site team|review pending|^Draft copy|No promise is made here|By checking this box/;

let fix={};try{fix=require('./fix.json')}catch(e){}
for(const l of ['ht','pt','fr','es']){const d={};let n=0;for(const f of fs.readdirSync('tr').filter(f=>f.startsWith('out-'+l+'-')).sort())for(const line of fs.readFileSync('tr/'+f,'utf8').split('\n')){const i=line.indexOf('|');if(i<0)continue;const k=L[+line.slice(0,i)];let t=line.slice(i+1).trim();if(!k||DROP.test(k)||t===k)continue;if(l==='fr')t=t.replace(/\{(\d+)\}[\s\u00a0\u202f]\$/g,'${$1}');d[h(k)]=t;n++}
 for(const [k,t] of Object.entries(fix[l]||{}))d[h(k)]=t;d['*']=P[l];
 fs.writeFileSync(`${OUT}/${l}.js`,'window.__etI18n&&window.__etI18n('+JSON.stringify(l)+','+JSON.stringify(d)+');\n');console.log(l,n,(fs.statSync(`${OUT}/${l}.js`).size/1024|0)+'KB',(require('zlib').gzipSync(fs.readFileSync(`${OUT}/${l}.js`)).length/1024|0)+'KB gz')}
