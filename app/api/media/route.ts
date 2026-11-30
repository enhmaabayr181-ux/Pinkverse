import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {createHmac,createHash,randomUUID} from 'node:crypto';
export const runtime='nodejs';
const enc=(s:string)=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const h=(k:Buffer|string,s:string)=>createHmac('sha256',k).update(s).digest();
function sign(method:string,key:string,seconds:number){
 const endpoint=new URL(process.env.R2_ENDPOINT?.trim()||'https://'+process.env.R2_ACCOUNT_ID?.trim()+'.r2.cloudflarestorage.com');
 const access=process.env.R2_ACCESS_KEY_ID?.trim(),secret=process.env.R2_SECRET_ACCESS_KEY?.trim(),bucket=process.env.R2_BUCKET_NAME?.trim();
 if(!access||!secret||!bucket||endpoint.protocol!=='https:'||!endpoint.hostname.endsWith('.r2.cloudflarestorage.com'))throw Error('R2 configuration missing');
 const date=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),day=date.slice(0,8),scope=day+'/auto/s3/aws4_request';
 const path='/'+enc(bucket)+'/'+key.split('/').map(enc).join('/');
 const q=Object.entries({'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':access+'/'+scope,'X-Amz-Date':date,'X-Amz-Expires':String(seconds),'X-Amz-SignedHeaders':'host'}).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>enc(k)+'='+enc(v)).join('&');
 const canonical=[method,path,q,'host:'+endpoint.host+'\n','host','UNSIGNED-PAYLOAD'].join('\n');
 const input=['AWS4-HMAC-SHA256',date,scope,createHash('sha256').update(canonical).digest('hex')].join('\n');
 const signature=h(h(h(h('AWS4'+secret,day),'auto'),'s3'),'aws4_request');
 return endpoint.origin+path+'?'+q+'&X-Amz-Signature='+createHmac('sha256',signature).update(input).digest('hex');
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
 if(b.action==='upload'){
 if(!admin.data)return reply({error:'Админ эрх шаардлагатай.'},403);
 if(!['video','subtitle'].includes(b.kind)||typeof b.size!=='number'||!Number.isSafeInteger(b.size)||b.size<=0||b.size>(b.kind==='video'?4*1024**3:2*1024**2))return reply({error:'Файлын хэмжээ эсвэл төрөл тохирохгүй.'},400);
 if(typeof b.movieId!=='string'||!/^[0-9a-f-]{36}$/i.test(b.movieId))return reply({error:'Кино сонгоно уу.'},400);
 const movie=await db.from('fm_movies').select('id').eq('id',b.movieId).maybeSingle();if(!movie.data)return reply({error:'Кино олдсонгүй.'},404);
 const key='media/'+movie.data.id+'/'+randomUUID()+(b.kind==='video'?'.mp4':'.vtt');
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
 const valid=(v:unknown)=>typeof v==='string'&&v.startsWith('media/'+episode.movie_id+'/')&&/^media\/[0-9a-f-]+\/[0-9a-f-]+\.(mp4|vtt)$/i.test(v);
 if(!valid(episode.video_path))return reply({error:'Видео файл тохируулаагүй.'},404);
 return reply({video:sign('GET',episode.video_path,7200),subtitle:valid(episode.subtitle_path)?sign('GET',episode.subtitle_path,7200):null});
 }
 return reply({error:'Үйлдэл буруу.'},400);
 }catch{return reply({error:'Медиа холболтын алдаа. R2 тохиргоог шалгана уу.'},500)}
}
