import express from "express";
import session from "express-session";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const COMMISSION = Math.min(50, Math.max(0, Number(process.env.PLATFORM_COMMISSION_PERCENT || 10)));
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY || "";

const db = new Database(path.join(__dirname, "data.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sellers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE,
  store_name TEXT NOT NULL, phone TEXT NOT NULL, country TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL,
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL,
  price_kobo INTEGER NOT NULL, image_url TEXT NOT NULL DEFAULT '',
  stock INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(seller_id) REFERENCES sellers(id)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  reference TEXT NOT NULL UNIQUE, amount_kobo INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL DEFAULT 'pending', payment_status TEXT NOT NULL DEFAULT 'pending',
  customer_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
  address TEXT NOT NULL, city TEXT NOT NULL, region TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '', country TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, product_id INTEGER NOT NULL,
  seller_id INTEGER NOT NULL, product_name TEXT NOT NULL, quantity INTEGER NOT NULL,
  unit_price_kobo INTEGER NOT NULL, commission_kobo INTEGER NOT NULL, seller_due_kobo INTEGER NOT NULL,
  payout_status TEXT NOT NULL DEFAULT 'unpaid',
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE IF NOT EXISTS seller_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);
const count = db.prepare("SELECT COUNT(*) AS n FROM products").get().n;
if (!count) {
  const demo = [
    ["Everyday Classic Sneakers","Fashion & Clothing","Comfortable everyday footwear.",450000,"https://images.unsplash.com/photo-1549298916-b41d501d3772?w=900",20],
    ["Wireless Headphones","Electronics","Wireless audio for daily use.",850000,"https://images.unsplash.com/photo-150 transmission",15],
    ["Glow Care Set","Beauty & Skincare","A sample beauty-care bundle.",320000,"https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?w=900",30],
    ["Minimal Wristwatch","Accessories","A clean, versatile wristwatch.",650000,"https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=900",12],
    ["Home Storage Basket","Home & Kitchen","Simple storage for your home.",180000,"https://images.unsplash.com/photo-1593085260707-5377ba37f868?w=900",25],
    ["Fitness Bottle","Sports & Fitness","Reusable bottle for workouts.",120000,"https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=900",40],
    ["Kids Backpack","Kids & Toys","A lightweight everyday backpack.",240000,"https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=900",18],
    ["Pantry Essentials Box","Groceries","A sample pantry bundle.",280000,"https://images.unsplash.com/photo-1542838132-92c53300491e?w=900",10]
  ];
  const demoSeller = db.prepare("INSERT OR IGNORE INTO sellers(user_id,store_name,phone,country,status) VALUES(0,'VELTRIX GLOBAL Store','0000000000','Nigeria','approved')").run();
  const sellerId = Number(demoSeller.lastInsertRowid) || db.prepare("SELECT id FROM sellers WHERE user_id=0").get().id;
  const ins = db.prepare("INSERT INTO products(seller_id,name,description,category,price_kobo,image_url,stock) VALUES(?,?,?,?,?,?,?)");
  for (const p of demo) {
    const image = p[4].includes("transmission") ? "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900" : p[4];
    ins.run(sellerId,p[0],p[2],p[1],p[3],image,p[5]);
  }
}

const mailer = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
  secure: Number(process.env.SMTP_PORT || 587) === 465,
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
}) : null;

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
// Paystack sends raw bytes; this route must be registered before express.json().
app.post("/api/paystack-webhook", express.raw({type:"application/json"}), (req,res) => {
  if (!PAYSTACK_SECRET) return res.sendStatus(503);
  const signature = req.headers["x-paystack-signature"];
  const digest = crypto.createHmac("sha512", PAYSTACK_SECRET).update(req.body).digest("hex");
  if (!signature || Buffer.byteLength(signature) !== Buffer.byteLength(digest) ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(digest))) return res.sendStatus(401);
  let event;
  try { event = JSON.parse(req.body.toString("utf8")); } catch { return res.sendStatus(400); }
  if (event.event === "charge.success") markPaid(event.data?.reference, event.data?.amount, event.data?.currency);
  res.sendStatus(200);
});
app.use(express.json({limit:"1mb"}));
app.use(session({
  name: "veltrix.sid", secret: process.env.SESSION_SECRET || "development-only-change-me",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly:true, sameSite:"lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000 }
}));
app.use(express.static(path.join(__dirname,"public")));

const safeUser = u => u ? ({id:u.id,name:u.name,email:u.email,role:u.role}) : null;
function requireAuth(req,res,next){ if(!req.session.userId) return res.status(401).json({error:"Please sign in first."}); next(); }
function requireAdmin(req,res,next){ const u=db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId); if(!u || u.role!=="admin") return res.status(403).json({error:"Admin access required."}); next(); }
function getApprovedSeller(userId){ return db.prepare("SELECT * FROM sellers WHERE user_id=? AND status='approved'").get(userId); }
function paystackRequest(endpoint, body) {
  return fetch(`https://api.paystack.co${endpoint}`, {
    method:"POST", headers:{"Authorization":`Bearer ${PAYSTACK_SECRET}`,"Content-Type":"application/json"},
    body:JSON.stringify(body)
  }).then(async r => { const j=await r.json(); if(!r.ok || !j.status) throw new Error(j.message || "Payment provider error"); return j.data; });
}
function markPaid(reference, amount, currency) {
  const order=db.prepare("SELECT * FROM orders WHERE reference=?").get(reference);
  if(!order || order.payment_status==="paid") return;
  if(Number(amount)!==order.amount_kobo || currency!=="NGN") return;
  db.prepare("UPDATE orders SET payment_status='paid',status='processing' WHERE id=?").run(order.id);
  const user=db.prepare("SELECT name FROM users WHERE id=?").get(order.user_id);
  if(mailer) mailer.sendMail({
    from:process.env.EMAIL_FROM || "VELTRIX GLOBAL <orders@example.com>", to:order.email,
    subject:`VELTRIX GLOBAL order ${order.reference} confirmed`,
    text:`Hello ${order.customer_name}, your payment was confirmed. Order reference: ${order.reference}. We will update you as your order is processed.`
  }).catch(err=>console.error("Email notification failed:",err.message));
}
app.get("/api/me",(req,res)=>res.json({user:safeUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId))}));
app.post("/api/register",async(req,res)=>{
  const {name,email,password}=req.body||{};
  if(!name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email||"") || !password || password.length<10)
    return res.status(400).json({error:"Enter your name, a valid email, and a password of at least 10 characters."});
  try {
    const hash=await bcrypt.hash(password,12);
    const role=email.trim().toLowerCase()===ADMIN_EMAIL && ADMIN_EMAIL ? "admin":"customer";
    const info=db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)").run(name.trim(),email.trim().toLowerCase(),hash,role);
    req.session.userId=Number(info.lastInsertRowid);
    res.json({user:safeUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId))});
  } catch { res.status(409).json({error:"That email may already be registered."}); }
});
app.post("/api/login",async(req,res)=>{
  const {email,password}=req.body||{};
  const user=db.prepare("SELECT * FROM users WHERE email=?").get((email||"").trim().toLowerCase());
  if(!user || !(await bcrypt.compare(password||"",user.password_hash))) return res.status(401).json({error:"Email or password is incorrect."});
  req.session.userId=user.id; res.json({user:safeUser(user)});
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.get("/api/products",(req,res)=>{
  const {category,q}=req.query;
  let sql=`SELECT p.id,p.name,p.description,p.category,p.price_kobo,p.image_url,p.stock,s.store_name
    FROM products p JOIN sellers s ON s.id=p.seller_id WHERE p.active=1 AND p.stock>0 AND s.status='approved'`;
  const args=[];
  if(category){sql+=" AND p.category=?";args.push(category);}
  if(q){sql+=" AND (p.name LIKE ? OR p.description LIKE ?)";args.push(`%${q}%`,`%${q}%`);}
  sql+=" ORDER BY p.created_at DESC";
  res.json({products:db.prepare(sql).all(...args)});
});
app.post("/api/seller/apply",requireAuth,(req,res)=>{
  const {storeName,phone,country,message}=req.body||{};
  if(!storeName?.trim() || !phone?.trim() || !country?.trim()) return res.status(400).json({error:"Store name, phone and country are required."});
  const existing=db.prepare("SELECT * FROM sellers WHERE user_id=?").get(req.session.userId);
  if(existing) return res.status(409).json({error:`Your seller application is already ${existing.status}.`});
  db.prepare("INSERT INTO sellers(user_id,store_name,phone,country,status) VALUES(?,?,?,?,'pending')").run(req.session.userId,storeName.trim(),phone.trim(),country.trim());
  db.prepare("INSERT INTO seller_applications(user_id,message) VALUES(?,?)").run(req.session.userId,message||"");
  res.json({ok:true,message:"Seller application submitted for admin review."});
});
app.get("/api/seller/me",requireAuth,(req,res)=>{
  const seller=db.prepare("SELECT * FROM sellers WHERE user_id=?").get(req.session.userId);
  const products=seller?db.prepare("SELECT * FROM products WHERE seller_id=? ORDER BY id DESC").all(seller.id):[];
  const orders=seller?db.prepare(`SELECT o.id,o.reference,o.status,o.payment_status,o.created_at,oi.product_name,oi.quantity,oi.seller_due_kobo,oi.payout_status
    FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.seller_id=? AND o.payment_status='paid' ORDER BY o.id DESC`).all(seller.id):[];
  res.json({seller,products,orders});
});
app.post("/api/seller/products",requireAuth,(req,res)=>{
  const seller=getApprovedSeller(req.session.userId); if(!seller) return res.status(403).json({error:"Your seller account must be approved first."});
  const {name,description,category,price,stock,imageUrl}=req.body||{};
  const priceKobo=Math.round(Number(price)*100);
  if(!name?.trim() || !category?.trim() || !Number.isFinite(priceKobo) || priceKobo<100 || !Number.isInteger(Number(stock)) || Number(stock)<0)
    return res.status(400).json({error:"Enter a product name, category, price of at least ₦1, and valid stock quantity."});
  db.prepare("INSERT INTO products(seller_id,name,description,category,price_kobo,image_url,stock) VALUES(?,?,?,?,?,?,?)")
    .run(seller.id,name.trim(),description||"",category.trim(),priceKobo,imageUrl||"",Number(stock));
  res.json({ok:true});
});
app.delete("/api/seller/products/:id",requireAuth,(req,res)=>{
  const seller=getApprovedSeller(req.session.userId); if(!seller) return res.status(403).json({error:"Approved seller account required."});
  const result=db.prepare("UPDATE products SET active=0 WHERE id=? AND seller_id=?").run(Number(req.params.id),seller.id);
  res.json({ok:result.changes>0});
});

app.post("/api/checkout",requireAuth,async(req,res)=>{
  if(!PAYSTACK_SECRET) return res.status(503).json({error:"Online payments are not configured yet. Add your Paystack secret key to the server environment."});
  const {items,shipping}=req.body||{};
  if(!Array.isArray(items)||!items.length||items.length>50) return res.status(400).json({error:"Your cart is empty or invalid."});
  const required=["customerName","email","phone","address","city","country"];
  if(!shipping || required.some(k=>!String(shipping[k]||"").trim())) return res.status(400).json({error:"Complete all required delivery details."});
  if(shipping.email.trim().toLowerCase()!==db.prepare("SELECT email FROM users WHERE id=?").get(req.session.userId).email) return res.status(400).json({error:"Use the email address on your account for checkout."});
  const clean=[], seen=new Set();
  let total=0;
  for(const item of items){
    const id=Number(item.id), qty=Number(item.quantity);
    if(!Number.isInteger(id)||!Number.isInteger(qty)||qty<1||qty>25||seen.has(id)) return res.status(400).json({error:"Invalid cart item."});
    seen.add(id);
    const p=db.prepare(`SELECT p.*,s.status AS seller_status FROM products p JOIN sellers s ON s.id=p.seller_id WHERE p.id=? AND p.active=1`).get(id);
    if(!p||p.seller_status!=="approved"||p.stock<qty) return res.status(400).json({error:`A product is unavailable or has insufficient stock (product ${id}).`});
    clean.push({...p,quantity:qty}); total+=p.price_kobo*qty;
  }
  const reference=`VELTRIX-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const create=db.transaction(()=>{
    const result=db.prepare(`INSERT INTO orders(user_id,reference,amount_kobo,customer_name,email,phone,address,city,region,postal_code,country,notes)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.session.userId,reference,total,shipping.customerName.trim(),shipping.email.trim().toLowerCase(),shipping.phone.trim(),shipping.address.trim(),shipping.city.trim(),shipping.region||"",shipping.postalCode||"",shipping.country.trim(),shipping.notes||"");
    const orderId=Number(result.lastInsertRowid);
    const ins=db.prepare(`INSERT INTO order_items(order_id,product_id,seller_id,product_name,quantity,unit_price_kobo,commission_kobo,seller_due_kobo)
      VALUES(?,?,?,?,?,?,?,?)`);
    for(const p of clean){
      const line=p.price_kobo*p.quantity, commission=Math.round(line*COMMISSION/100);
      ins.run(orderId,p.id,p.seller_id,p.name,p.quantity,p.price_kobo,commission,line-commission);
      db.prepare("UPDATE products SET stock=stock-? WHERE id=?").run(p.quantity,p.id);
    }
    return orderId;
  });
  try {
    create();
    const payment=await paystackRequest("/transaction/initialize",{
      email:shipping.email.trim().toLowerCase(),amount:total,currency:"NGN",reference,
      callback_url:`${BASE_URL}/?payment=return`,
      metadata:{custom_fields:[{display_name:"Order Reference",variable_name:"order_reference",value:reference}]}
    });
    res.json({authorizationUrl:payment.authorization_url,reference});
  } catch(err) {
    const failedOrder = db.prepare("SELECT id FROM orders WHERE reference=?").get(reference);
    if (failedOrder) {
      const restore = db.transaction(() => {
        for (const p of clean) db.prepare("UPDATE products SET stock=stock+? WHERE id=?").run(p.quantity,p.id);
        db.prepare("UPDATE orders SET status='payment_error' WHERE id=? AND payment_status='pending'").run(failedOrder.id);
      });
      restore();
    }
    res.status(502).json({error:err.message||"Could not start payment."});
  }
});
app.get("/api/payment/verify/:reference",requireAuth,async(req,res)=>{
  if(!PAYSTACK_SECRET) return res.status(503).json({error:"Payments are not configured."});
  try{
    const order=db.prepare("SELECT * FROM orders WHERE reference=? AND user_id=?").get(req.params.reference,req.session.userId);
    if(!order) return res.status(404).json({error:"Order not found."});
    const response=await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(order.reference)}`,{headers:{Authorization:`Bearer ${PAYSTACK_SECRET}`}});
    const data=await response.json();
    if(!response.ok||!data.status) throw new Error(data.message||"Verification failed.");
    if(data.data.status==="success") markPaid(order.reference,data.data.amount,data.data.currency);
    res.json({status:db.prepare("SELECT payment_status FROM orders WHERE id=?").get(order.id).payment_status,reference:order.reference});
  }catch(err){res.status(502).json({error:err.message});}
});
app.get("/api/orders",requireAuth,(req,res)=>{
  const orders=db.prepare("SELECT id,reference,amount_kobo,currency,status,payment_status,created_at FROM orders WHERE user_id=? ORDER BY id DESC").all(req.session.userId);
  res.json({orders});
});

app.get("/api/admin/overview",requireAuth,requireAdmin,(req,res)=>{
  res.json({
    users:db.prepare("SELECT id,name,email,role,created_at FROM users ORDER BY id DESC LIMIT 100").all(),
    sellers:db.prepare(`SELECT s.*,u.name,u.email FROM sellers s JOIN users u ON u.id=s.user_id ORDER BY s.id DESC`).all(),
    products:db.prepare("SELECT p.*,s.store_name FROM products p JOIN sellers s ON s.id=p.seller_id ORDER BY p.id DESC LIMIT 200").all(),
    orders:db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 200").all(),
    payouts:db.prepare(`SELECT oi.*,o.reference,s.store_name FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN sellers s ON s.id=oi.seller_id WHERE o.payment_status='paid' ORDER BY oi.id DESC`).all()
  });
});
app.post("/api/admin/sellers/:id/status",requireAuth,requireAdmin,(req,res)=>{
  const status=req.body?.status;
  if(!["approved","rejected","suspended"].includes(status)) return res.status(400).json({error:"Invalid seller status."});
  db.prepare("UPDATE sellers SET status=? WHERE id=?").run(status,Number(req.params.id)); res.json({ok:true});
});
app.post("/api/admin/orders/:id/status",requireAuth,requireAdmin,(req,res)=>{
  const status=req.body?.status;
  if(!["processing","shipped","delivered","cancelled"].includes(status)) return res.status(400).json({error:"Invalid order status."});
  db.prepare("UPDATE orders SET status=? WHERE id=?").run(status,Number(req.params.id)); res.json({ok:true});
});
app.post("/api/admin/payouts/:itemId/mark-paid",requireAuth,requireAdmin,(req,res)=>{
  const item=db.prepare(`SELECT oi.id FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.id=? AND o.payment_status='paid'`).get(Number(req.params.itemId));
  if(!item) return res.status(404).json({error:"Paid order item not found."});
  db.prepare("UPDATE order_items SET payout_status='paid' WHERE id=?").run(item.id); res.json({ok:true});
});
app.get("/api/health",(req,res)=>res.json({ok:true,app:"VELTRIX GLOBAL"}));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`VELTRIX GLOBAL running on ${BASE_URL}`));
