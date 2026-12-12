import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {createHmac,createHash,randomUUID} from 'node:crypto';
export const runtime='nodejs';
const enc=(s:string)=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const h=(k:Buffer|string,s:string)=>createHmac('sha256',k).update(s).digest();
function sign(method:string,key:string,seconds:number,extra:Record<string,string>={}){
 const endpoint=new URL(process.env.R2_ENDPOINT?.trim()||'https://'+process.env.R2_ACCOUNT_ID?.trim()+'.r2.cloudflarestorage.com');
 const access=process.env.R2_ACCESS_KEY_ID?.trim(),secret=process.env.R2_SECRET_ACCESS_KEY?.trim(),bucket=process.env.R2_BUCKET_NAME?.trim();
 if(!access||!secret||!bucket||endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.r2.cloudflarestorage.com'))throw Error('R2 configuration missing');
 const date=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),day=date.slice(0,8),scope=day+'/auto/s3/aws4_request';
 const path='/'+enc(bucket)+'/'+key.split('/').map(enc).join('/');
 const q=Object.entries({'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':access+'/'+scope,'X-Amz-Date':date,'X-Amz-Expires':String(seconds),'X-Amz-SignedHeaders':'host',...extra}).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>enc(k)+'='+enc(v)).join('&');
 const canonical=[method,path,q,'host:'+endpoint.host+'\n','host','UNSIGNED-PAYLOAD'].join('\n');
 const input=['AWS4-HMAC-SHA256',date,scope,createHash('sha256').update(canonical).digest('hex')].join('\n');
 const signature=h(h(h(h('AWS4'+secret,day),'auto'),'s3'),'aws4_request');
 return endpoint.origin+path+'?'+q+'&X-Amz-Signature='+createHmac('sha256',signature).update(input).digest('hex');
}
async function signedRequest(method:string,key:string,query:Record<string,string>,body?:string,contentType?:string){
 const endpoint=new URL(process.env.R2_ENDPOINT?.trim()||'https://'+process.env.R2_ACCOUNT_ID?.trim()+'.r2.cloudflarestorage.com');
 const access=process.env.R2_ACCESS_KEY_ID?.trim(),secret=process.env.R2_SECRET_ACCESS_KEY?.trim(),bucket=process.env.R2_BUCKET_NAME?.trim();
 if(!access||!secret||!bucket||endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.r2.cloudflarestorage.com'))throw Error('R2 configuration missing');
 const date=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),day=date.slice(0,8),scope=day+'/auto/s3/aws4_request';
 const path='/'+enc(bucket)+'/'+key.split('/').map(enc).join('/');
 const q=Object.entries(query).map(([k,v])=>[enc(k),enc(v)]).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('&');
 const hash=createHash('sha256').update(body||'').digest('hex');
 const headers:Record<string,string>={host:endpoint.host,'x-amz-content-sha256':hash,'x-amz-date':date};
 if(contentType)headers['content-type']=contentType;
 const names=Object.keys(headers).sort(),signed=names.join(';'),canonicalHeaders=names.map(k=>k+':'+headers[k]+'\n').join('');
 const canonical=[method,path,q,canonicalHeaders,signed,hash].join('\n');
 const input=['AWS4-HMAC-SHA256',date,scope,createHash('sha256').update(canonical).digest('hex')].join('\n');
 const signingKey=h(h(h(h('AWS4'+secret,day),'auto'),'s3'),'aws4_request');
 headers.Authorization='AWS4-HMAC-SHA256 Credential='+access+'/'+scope+', SignedHeaders='+signed+', Signature='+createHmac('sha256',signingKey).update(input).digest('hex');
 delete headers.host;
 return fetch(endpoint.origin+path+(q?'?'+q:''),{method,headers,body,signal:AbortSignal.timeout(45000),redirect:'manual'});
}
export async function POST(req:NextRequest){
 const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
 try{
 const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return reply({error:'Нэвтэрнэ үү.'},401);
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL||'https://jkfiwammkhwqunsqwgbn.supabase.co',process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||'sb_publishable_k5GQ6SAcdDBIlMthZMg5jg_LkQQnIy_',{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error}=await db.auth.getUser(token);if(error||!user)return reply({error:'Нэвтрэх эрх хүчингүй.'},401);
 const admin=await db.from('fm_admins').select('user_id').eq('user_id',user.id).maybeSingle();
 const b=await req.json();
 if(['multipart-init','multipart-part','multipart-complete','multipart-abort'].includes(b.action)){
 if(!admin.data)return reply({error:'Админ эрх шаардлагатай.'},403);
 if(b.action==='multipart-init'){
 if(typeof b.movieId!=='string'||!/^[0-9a-f-]{36}$/i.test(b.movieId)||!Number.isSafeInteger(b.size)||b.size<=0||b.size>10*1024**3)return reply({error:'Видео мэдээлэл буруу.'},400);
 const movie=await db.from('fm_movies').select('id').eq('id',b.movieId).maybeSingle();if(!movie.data)return reply({error:'Кино олдсонгүй.'},404);
 const ext=b.format==='mov'?'mov':'mp4';
 const key='media/'+movie.data.id+'/'+randomUUID()+'.'+ext;
 const response=await signedRequest('POST',key,{uploads:''},undefined,ext==='mov'?'video/quicktime':'video/mp4');
 const xml=await response.text();const uploadId=xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1];
 if(!response.ok||!uploadId)return reply({error:'R2 multipart эхлүүлэх алдаа: HTTP '+response.status+' '+(xml.match(/<Code>([^<]+)<\/Code>/)?.[1]||'')},502);
 return reply({key,uploadId,partSize:8*1024*1024});
 }
 const key=typeof b.key==='string'?b.key:'',uploadId=typeof b.uploadId==='string'?b.uploadId:'';
 if(!/^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(mp4|mov)$/i.test(key)||!uploadId||uploadId.length>2048)return reply({error:'Upload мэдээлэл буруу.'},400);
 if(b.action==='multipart-part'){
 if(!Number.isInteger(b.part)||b.part<1||b.part>10000)return reply({error:'Хэсгийн дугаар буруу.'},400);
 return reply({url:sign('PUT',key,900,{partNumber:String(b.part),uploadId})});
 }
 if(b.action==='multipart-abort'){
 const response=await signedRequest('DELETE',key,{uploadId});return reply({ok:response.ok},response.ok?200:502);
 }
 const parts=b.parts;
 if(!Array.isArray(parts)||!parts.length||parts.length>10000||parts.some((p:{part:number;etag:string},i:number)=>!p||p.part!==i+1||typeof p.etag!=='string'||!/^"?[a-f0-9]{32}"?$/i.test(p.etag)))return reply({error:'Хэсгийн баталгаажуулалт буруу.'},400);
 const xml='<CompleteMultipartUpload>'+parts.map((p:{part:number;etag:string})=>'<Part><PartNumber>'+p.part+'</PartNumber><ETag>"'+p.etag.replace(/"/g,'')+'"</ETag></Part>').join('')+'</CompleteMultipartUpload>';
 const response=await signedRequest('POST',key,{uploadId},xml,'application/xml');
 const result=await response.text();if(!response.ok||/<Error[ >]/.test(result)||!result.includes('CompleteMultipartUploadResult'))return reply({error:'R2 нэгтгэх алдаа: HTTP '+response.status+' '+(result.match(/<Code>([^<]+)<\/Code>/)?.[1]||'')},502);
 return reply({key});
 }

 if(b.action==='upload'){
 if(!admin.data)return reply({error:'Админ эрх шаардлагатай.'},403);
 if(!['video','subtitle'].includes(b.kind)||typeof b.size!=='number'||!Number.isSafeInteger(b.size)||b.size<=0||b.size>(b.kind==='video'?10*1024**3:2*1024**2))return reply({error:'Файлын хэмжээ эсвэл төрөл тохирохгүй.'},400);
 if(typeof b.movieId!=='string'||!/^[0-9a-f-]{36}$/i.test(b.movieId))return reply({error:'Кино сонгоно уу.'},400);
 const movie=await db.from('fm_movies').select('id').eq('id',b.movieId).maybeSingle();if(!movie.data)return reply({error:'Кино олдсонгүй.'},404);
 const key='media/'+movie.data.id+'/'+randomUUID()+(b.kind==='video'?(b.format==='mov'?'.mov':'.mp4'):'.vtt');
 const url=sign('PUT',key,900);
 const origin='https://pinkverse-webtoon.vercel.app';
 try{
 const check=await fetch(url,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'PUT','Access-Control-Request-Headers':'content-type'},signal:AbortSignal.timeout(10000),redirect:'manual'});
 const allowed=check.headers.get('access-control-allow-origin');
 const methods=check.headers.get('access-control-allow-methods')||'';
 if(!check.ok||(allowed!==origin&&allowed!=='*')||!methods.toUpperCase().split(',').some(m=>m.trim()==='PUT'))return reply({error:'R2 CORS шалгалт: HTTP '+check.status+'; origin '+(allowed===origin?'зөв':'зөвшөөрөгдөөгүй')+'. Bucket болон endpoint тохиргоог шалгана уу.'},502);
 }catch{return reply({error:'Vercel серверээс R2 endpoint рүү холбогдож чадсангүй. R2_ENDPOINT болон bucket бүсийг шалгана уу.'},502)}
 return reply({key,url});
 }
 if(b.action==='play'){
 const ep=await db.from('fm_episodes').select('video_path,subtitle_path,movie_id,published').eq('id',b.episodeId).maybeSingle();
 const episode=ep.data;
 if(!episode)return reply({error:'Анги олдсонгүй.'},404);
 if(!admin.data){
 const movie=await db.from('fm_movies').select('id').eq('id',episode.movie_id).eq('published',true).maybeSingle();
 const member=await db.from('fm_memberships').select('expires_at').eq('user_id',user.id).gt('expires_at',new Date().toISOString()).maybeSingle();
 if(!movie.data||!episode.published||!member.data)return reply({error:'Хүчинтэй VIP эрх шаардлагатай.'},403);
 }
 const valid=(v:unknown)=>typeof v==='string'&&v.startsWith('media/'+episode.movie_id+'/')&&/^media\/[0-9a-f-]+\/[0-9a-f-]+\.(mp4|mov|vtt)$/i.test(v);
 if(!valid(episode.video_path))return reply({error:'Видео файл тохируулаагүй.'},404);
 const video=sign('GET',episode.video_path,7200);
 if(b.diagnose===true){
  if(!admin.data)return reply({error:'Админ эрх шаардлагатай.'},403);
  try{
   const check=await fetch(video,{headers:{Range:'bytes=0-0',Origin:req.nextUrl.origin},cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(12000)});
   const result={status:check.status,contentType:check.headers.get('content-type'),contentRange:check.headers.get('content-range'),length:check.headers.get('content-length'),cors:check.headers.get('access-control-allow-origin')===req.nextUrl.origin||check.headers.get('access-control-allow-origin')==='*'};
   await check.body?.cancel().catch(()=>{});
   return reply({diagnostic:result});
  }catch{return reply({error:'R2 файл шалгахад холболт тасарсан эсвэл хугацаа хэтэрсэн.'},502);}
 }
 return reply({video,subtitle:valid(episode.subtitle_path)?sign('GET',episode.subtitle_path,7200):null,canDiagnose:!!admin.data});
 }
 return reply({error:'Үйлдэл буруу.'},400);
 }catch{return reply({error:'Медиа холболтын алдаа. R2 тохиргоог шалгана уу.'},500)}
}
