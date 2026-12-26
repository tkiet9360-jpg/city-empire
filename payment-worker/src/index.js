const cors = (origin) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: {"Content-Type":"application/json; charset=utf-8", ...headers}
});
const bytesToHex = (b) => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function sha256(s){return bytesToHex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));}
async function hmac(secret, data){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return bytesToHex(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(data)));
}
function safeEqual(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;}
function signData(fields){return Object.keys(fields).sort().map(k=>k+"="+fields[k]).join("&");}
const PACKAGES={
  p20:{amount:20000,gems:200},
  p50:{amount:50000,gems:550},
  p100:{amount:100000,gems:1200},
  p200:{amount:200000,gems:2500},
  p500:{amount:500000,gems:6500}
};
async function accountFromRequest(req,env){
  const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
  if(!token||token.length<32)return null;
  return await env.DB.prepare("SELECT id,gems FROM accounts WHERE token_hash=?").bind(await sha256(token)).first();
}
async function handle(req,env){
  const url=new URL(req.url);
  const origin=req.headers.get("Origin")||"";
  const allowed=env.ALLOWED_ORIGIN||"";
  const headers=cors(allowed);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(origin!==allowed)return json({error:"Origin không được phép."},403,headers);
  if(url.pathname==="/health")return json({ok:true,service:"CITY EMPIRE MoMo API"},200,headers);
  if(url.pathname==="/api/account"&&req.method==="POST"){
    const id=crypto.randomUUID(), token=bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare("INSERT INTO accounts(id,token_hash,gems,created_at) VALUES(?,?,0,?)").bind(id,await sha256(token),Date.now()).run();
    return json({accountId:id,token,gems:0},200,headers);
  }
  const account=await accountFromRequest(req,env);
  if(!account)return json({error:"Phiên ví không hợp lệ. Hãy tạo ví mới hoặc khôi phục bằng mã ví."},401,headers);
  if(url.pathname==="/api/wallet"&&req.method==="GET"){
    return json({accountId:account.id,gems:account.gems},200,headers);
  }
  if(url.pathname==="/api/order"&&req.method==="POST"){
    let body;try{body=await req.json()}catch{return json({error:"Dữ liệu không hợp lệ."},400,headers);}
    const pack=PACKAGES[body.packageId];
    if(!pack)return json({error:"Gói nạp không hợp lệ."},400,headers);
    if(!env.MOMO_PARTNER_CODE||!env.MOMO_ACCESS_KEY||!env.MOMO_SECRET_KEY||!env.MOMO_IPN_URL||!env.PUBLIC_GAME_URL){
      return json({error:"Cổng MoMo chưa được cấu hình thông tin đối tác."},503,headers);
    }
    const orderId="CE"+Date.now().toString(36).toUpperCase()+crypto.randomUUID().replace(/-/g,"").slice(0,12).toUpperCase();
    const requestId=crypto.randomUUID();
    const redirectUrl=env.PUBLIC_GAME_URL+"?payment=return&orderId="+encodeURIComponent(orderId);
    const ipnUrl=env.MOMO_IPN_URL;
    const extraData=btoa(JSON.stringify({accountId:account.id,packageId:body.packageId}));
    const fields={accessKey:env.MOMO_ACCESS_KEY,amount:String(pack.amount),extraData,ipnUrl,orderId,orderInfo:"CITY EMPIRE - Nap "+pack.gems+" Diamonds",partnerCode:env.MOMO_PARTNER_CODE,redirectUrl,requestId,requestType:"captureWallet"};
    const signature=await hmac(env.MOMO_SECRET_KEY,signData(fields));
    await env.DB.prepare("INSERT INTO orders(order_id,account_id,amount,gems,status,created_at) VALUES(?,?,?,?, 'pending', ?)").bind(orderId,account.id,pack.amount,pack.gems,Date.now()).run();
    const endpoint=env.MOMO_ENV==="production"?"https://payment.momo.vn/v2/gateway/api/create":"https://test-payment.momo.vn/v2/gateway/api/create";
    let result;
    try{
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields,partnerName:env.MOMO_PARTNER_NAME||"CITY EMPIRE",storeId:env.MOMO_STORE_ID||"CITYEMPIRE",lang:"vi",autoCapture:true,signature}),signal:AbortSignal.timeout(35000)});
      result=await response.json();
    }catch(e){return json({error:"Không kết nối được MoMo. Vui lòng thử lại."},502,headers);}
    if(result.resultCode!==0||!result.payUrl){
      await env.DB.prepare("UPDATE orders SET status='failed' WHERE order_id=?").bind(orderId).run();
      return json({error:result.message||"MoMo không tạo được giao dịch.",code:result.resultCode},502,headers);
    }
    return json({orderId,payUrl:result.payUrl,amount:pack.amount,gems:pack.gems},200,headers);
  }
  if(url.pathname==="/api/order"&&req.method==="GET"){
    const orderId=url.searchParams.get("id")||"";
    const order=await env.DB.prepare("SELECT order_id,amount,gems,status,paid_at FROM orders WHERE order_id=? AND account_id=?").bind(orderId,account.id).first();
    if(!order)return json({error:"Không tìm thấy đơn hàng."},404,headers);
    const wallet=await env.DB.prepare("SELECT gems FROM accounts WHERE id=?").bind(account.id).first();
    return json({...order,walletGems:wallet?.gems||0},200,headers);
  }
  return json({error:"Không tìm thấy API."},404,headers);
}
async function momoIpn(req,env){
  let p;try{p=await req.json()}catch{return json({message:"bad request"},400);}
  const fields={accessKey:env.MOMO_ACCESS_KEY,amount:String(p.amount??""),extraData:p.extraData??"",message:p.message??"",orderId:p.orderId??"",orderType:p.orderType??"",partnerCode:p.partnerCode??"",payType:p.payType??"",requestId:p.requestId??"",responseTime:String(p.responseTime??""),resultCode:String(p.resultCode??""),transId:String(p.transId??"")};
  const expected=await hmac(env.MOMO_SECRET_KEY,signData(fields));
  if(!safeEqual(expected,p.signature||"")||p.partnerCode!==env.MOMO_PARTNER_CODE)return json({message:"invalid signature"},401);
  const order=await env.DB.prepare("SELECT order_id,amount,status FROM orders WHERE order_id=?").bind(p.orderId).first();
  if(!order||Number(p.amount)!==order.amount)return json({message:"order mismatch"},400);
  if(Number(p.resultCode)===0){
    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status='paid',trans_id=?,paid_at=? WHERE order_id=? AND status='pending' AND amount=?").bind(String(p.transId),Date.now(),p.orderId,Number(p.amount)),
      env.DB.prepare("UPDATE accounts SET gems=gems+(SELECT gems FROM orders WHERE order_id=? AND status='paid' AND credited_at IS NULL) WHERE id=(SELECT account_id FROM orders WHERE order_id=? AND status='paid' AND credited_at IS NULL)").bind(p.orderId,p.orderId),
      env.DB.prepare("UPDATE orders SET credited_at=? WHERE order_id=? AND status='paid' AND credited_at IS NULL").bind(Date.now(),p.orderId)
    ]);
  }else{
    await env.DB.prepare("UPDATE orders SET status='failed' WHERE order_id=? AND status='pending'").bind(p.orderId).run();
  }
  return json({message:"ok"});
}
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    try{
      if(url.pathname==="/api/momo/ipn"&&req.method==="POST")return await momoIpn(req,env);
      return await handle(req,env);
    }catch(e){return json({error:"Lỗi máy chủ."},500,cors(env.ALLOWED_ORIGIN||""));}
  }
};