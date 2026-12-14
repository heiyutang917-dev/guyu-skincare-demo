// Open-Meteo non-commercial demo API. Cache only in this tab, never persist coordinates.
const cache=new Map();
async function request(base,params,signal){
  const url=base+'?'+new URLSearchParams(params);
  const hit=cache.get(url);
  if(hit && Date.now()-hit.time<15*60000)return hit.value;
  const controller=new AbortController(),abort=()=>controller.abort();
  if(signal?.aborted)throw new Error('已取消');
  signal?.addEventListener('abort',abort,{once:true});
  const timeout=setTimeout(abort,8000);
  try{
    const response=await fetch(url,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer'});
    if(!response.ok)throw new Error();
    const value=await response.json();
    if(value.error)throw new Error();
    if(cache.size>=20)cache.delete(cache.keys().next().value);
    cache.set(url,{time:Date.now(),value});
    return value;
  } catch {throw new Error('天气服务暂时不可用，请稍后重试');}
  finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
}
export async function searchCity(name,signal){
  if(!name.trim())throw new Error('请输入城市');
  const data=await request('https://geocoding-api.open-meteo.com/v1/search',
    {name:name.trim().slice(0,50),language:'zh',count:6},signal);
  const cities=(data.results||[]).map(c=>({
    city:[...new Set([c.name,c.admin1,c.country].filter(Boolean))].join(' · '),
    latitude:c.latitude,longitude:c.longitude
  }));
  if(!cities.length)throw new Error('未找到城市，请尝试拼音或其他名称');
  return cities;
}
export function locate(){
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error('无法定位，可手动搜索城市'));
    if(!navigator.geolocation)return fail();
    navigator.geolocation.getCurrentPosition(({coords})=>resolve({
      city:'当前位置',latitude:coords.latitude,longitude:coords.longitude
    }),fail,{enableHighAccuracy:false,timeout:7000,maximumAge:600000});
  });
}
export async function forecast({latitude,longitude,city},signal){
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude))throw new Error('请重新选择城市');
  const result=await request('https://api.open-meteo.com/v1/forecast',{
    latitude:latitude.toFixed(1),longitude:longitude.toFixed(1),
    current:'temperature_2m,relative_humidity_2m',daily:'uv_index_max',timezone:'auto',forecast_days:1
  },signal);
  const {current,daily,timezone}=result;
  const time=current?.time, uv=daily?.uv_index_max?.[0];
  if(!timezone||!time||daily?.time?.[0]!==time.slice(0,10)||
     ![current.temperature_2m,current.relative_humidity_2m,uv].every(Number.isFinite))
    throw new Error('天气数据不完整，请稍后重试');
  return {city,timezone,time,uv,temperature:current.temperature_2m,humidity:current.relative_humidity_2m};
}
