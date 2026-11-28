import { AsyncLocalStorage } from "node:async_hooks";
import { seedDemo } from "../lib/seed";

type ApiEnvironment = { DB: D1Database; DEMO_PASSWORD?: string };
const requestEnvironment = new AsyncLocalStorage<ApiEnvironment>();

type Role = "admin" | "compras" | "estoque" | "vendas" | "financeiro";
type DemoUser = { id: string; email: string; name: string; role: Role };
type BindValue = string | number | null;

const SESSION_COOKIE = "romaneio_session";
const COOKIE_MAX_AGE = 60 * 60 * 8;
const allowed: Record<string, Role[]> = {
  "product.create": ["admin"],
  "product.update": ["admin"],
  "supplier.create": ["admin", "compras"],
  "customer.create": ["admin", "vendas"],
  "warehouse.create": ["admin", "estoque"],
  "purchase.create": ["admin", "compras"],
  "purchase.receive": ["admin", "compras", "estoque"],
  "sale.create": ["admin", "vendas"],
  "fulfillment.pick": ["admin", "estoque"],
  "fulfillment.ship": ["admin", "estoque"],
  "inventory.adjust": ["admin", "estoque"],
  "inventory.transfer": ["admin", "estoque"],
  "finance.pay": ["admin", "financeiro"],
  "settings.update": ["admin"],
  "settings.updateAll": ["admin"],
};

function database() {
  const env = requestEnvironment.getStore();
  if (!env?.DB) throw new Error("D1 indisponível nesta publicação.");
  return env.DB;
}

function json(body: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(body, { status, headers });
}

function cleanText(value: unknown, field: string, max = 180) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new Error(`${field} é obrigatório e deve ter até ${max} caracteres.`);
  }
  return value.trim();
}

function positiveInt(value: unknown, field: string, max = 100000) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > max) throw new Error(`${field} deve ser um número inteiro positivo.`);
  return number;
}

function moneyCents(value: unknown, field: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 99999999) throw new Error(`${field} deve ser maior que zero.`);
  return Math.round(amount * 100);
}

function daysFromToday(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getCookie(request: Request) {
  const raw = request.headers.get("cookie") ?? "";
  const match = raw.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function currentUser(request: Request): Promise<DemoUser | null> {
  const token = getCookie(request);
  if (!token) return null;
  return database().prepare(`
    SELECT u.id, u.email, u.name, u.role
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ? AND u.active = 1
  `).bind(token, new Date().toISOString()).first<DemoUser>();
}

async function requireUser(request: Request) {
  const user = await currentUser(request);
  if (!user) throw Object.assign(new Error("Entre na demonstração para continuar."), { status: 401 });
  return user;
}

function statement(sql: string, ...values: BindValue[]) {
  return database().prepare(sql).bind(...values);
}

function audit(user: DemoUser, entity: string, entityId: string, action: string, details: unknown) {
  return statement(
    "INSERT INTO audit_logs (id,actor_id,entity_type,entity_id,action,details,created_at) VALUES (?,?,?,?,?,?,?)",
    crypto.randomUUID(), user.id, entity, entityId, action, JSON.stringify(details), new Date().toISOString(),
  );
}

async function passwordHash(password: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`romaneio-demo-v1:${password}`));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function login(request: Request) {
  const db = database();
  await seedDemo(db, requestEnvironment.getStore()?.DEMO_PASSWORD ?? "");
  const input = await request.json() as { email?: unknown; password?: unknown };
  const email = cleanText(input.email, "Perfil", 40).toLowerCase();
  const password = cleanText(input.password, "Senha", 100);
  const user = await db.prepare("SELECT id,email,name,role,password_hash FROM users WHERE email = ? AND active = 1").bind(email).first<DemoUser & { password_hash: string }>();
  if (!user || user.password_hash !== await passwordHash(password)) return json({ error: "E-mail ou senha incorretos." }, 401);
  const token = crypto.randomUUID() + crypto.randomUUID().replaceAll("-", "");
  const expiresAt = new Date(Date.now() + COOKIE_MAX_AGE * 1000).toISOString();
  await db.batch([
    statement("DELETE FROM auth_sessions WHERE expires_at <= ?", new Date().toISOString()),
    statement("INSERT INTO auth_sessions (token,user_id,expires_at) VALUES (?,?,?)", token, user.id, expiresAt),
    audit(user, "session", user.id, "login", { role: user.role }),
  ]);
  return json({ user: { id: user.id, email: user.email, name: user.name, role: user.role } }, 200, {
    "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE}`,
  });
}

async function state(request: Request) {
  const user = await requireUser(request);
  const db = database();
  const [products, suppliers, customers, warehouses, lots, purchases, purchaseItems, sales, salesItems, allocations, finance, movements, auditRows, settings, salesTrend, topProducts, priceLists] = await Promise.all([
    db.prepare(`SELECT p.*, COALESCE(SUM(l.quantity_on_hand),0) AS stock, COALESCE(SUM(l.quantity_reserved),0) AS reserved FROM products p LEFT JOIN inventory_lots l ON l.product_id=p.id GROUP BY p.id ORDER BY p.name`).all(),
    db.prepare("SELECT * FROM suppliers ORDER BY name").all(),
    db.prepare("SELECT * FROM customers ORDER BY name").all(),
    db.prepare("SELECT * FROM warehouses ORDER BY name").all(),
    db.prepare(`SELECT l.*,p.name AS product_name,p.sku,w.name AS warehouse_name FROM inventory_lots l JOIN products p ON p.id=l.product_id JOIN warehouses w ON w.id=l.warehouse_id ORDER BY l.expiry_date`).all(),
    db.prepare(`SELECT po.*,s.name AS supplier_name FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id ORDER BY po.ordered_at DESC`).all(),
    db.prepare("SELECT pi.*,p.name AS product_name,p.sku FROM purchase_items pi JOIN products p ON p.id=pi.product_id").all(),
    db.prepare(`SELECT so.*,c.name AS customer_name FROM sales_orders so JOIN customers c ON c.id=so.customer_id ORDER BY so.created_at DESC`).all(),
    db.prepare("SELECT si.*,p.name AS product_name,p.sku,p.image_index FROM sales_items si JOIN products p ON p.id=si.product_id").all(),
    db.prepare("SELECT * FROM sale_allocations").all(),
    db.prepare(`SELECT f.*,COALESCE(s.name,c.name,'') AS counterparty FROM financial_entries f LEFT JOIN suppliers s ON s.id=f.supplier_id LEFT JOIN customers c ON c.id=f.customer_id ORDER BY f.due_date`).all(),
    db.prepare(`SELECT m.*,p.name AS product_name,p.sku,w.name AS warehouse_name,u.name AS actor_name FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN warehouses w ON w.id=m.warehouse_id JOIN users u ON u.id=m.created_by ORDER BY m.created_at DESC LIMIT 120`).all(),
    db.prepare(`SELECT a.*,u.name AS actor_name,u.role FROM audit_logs a JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 120`).all(),
    db.prepare("SELECT key,value FROM app_settings ORDER BY key").all(),
    db.prepare("SELECT substr(created_at,1,10) AS day,SUM(total_cents) AS amount_cents,COUNT(*) AS orders FROM sales_orders WHERE status='shipped' AND date(created_at)>=date('now','-6 days') GROUP BY substr(created_at,1,10) ORDER BY day").all(),
    db.prepare("SELECT p.id,p.name,p.image_index,SUM(si.quantity_picked) AS quantity,SUM(si.quantity_picked*si.unit_price_cents) AS amount_cents FROM sales_items si JOIN sales_orders so ON so.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE so.status='shipped' GROUP BY p.id ORDER BY quantity DESC LIMIT 5").all(),
    db.prepare("SELECT * FROM price_list_items ORDER BY price_table,product_id").all(),
  ]);
  const can = (...roles: Role[]) => roles.includes(user.role);
  return json({
    user,
    products: user.role === "vendas" ? products.results.map((row: Record<string,unknown>)=>{const {cost_cents,...visible}=row;return visible;}) : products.results,
    priceLists: priceLists.results,
    suppliers: can("admin","compras") ? suppliers.results : [],
    customers: can("admin","vendas") ? customers.results : [],
    warehouses: warehouses.results,
    lots: can("admin","estoque","compras") ? lots.results : [],
    purchases: can("admin","compras","estoque") ? purchases.results : [],
    purchaseItems: can("admin","compras","estoque") ? purchaseItems.results : [],
    sales: can("admin","vendas","estoque") ? sales.results : [],
    salesItems: can("admin","vendas","estoque") ? salesItems.results : [],
    allocations: can("admin","estoque") ? allocations.results : [],
    finance: can("admin","financeiro") ? finance.results : [],
    movements: can("admin","estoque") ? movements.results : [],
    audit: can("admin") ? auditRows.results : auditRows.results.filter((row: {actor_id:string})=>row.actor_id===user.id),
    settings: settings.results.filter((row: {key:string}) => row.key === (user.role === "admin" ? "discount.admin.max" : "discount.sales.max") || (user.role === "admin" && row.key === "discount.sales.max") || row.key === "stock.nearExpiryDays"),
    salesTrend: salesTrend.results,
    topProducts: topProducts.results,
  });
}

async function createProduct(input: Record<string, unknown>, user: DemoUser) {
  const id = crypto.randomUUID();
  const sku = cleanText(input.sku, "SKU", 50).toUpperCase();
  const name = cleanText(input.name, "Nome do produto");
  const category = cleanText(input.category, "Categoria", 60);
  const unit = cleanText(input.unit, "Unidade", 16);
  const cost = moneyCents(input.cost, "Custo");
  const price = moneyCents(input.price, "Preço");
  const minimum = Number(input.minStock ?? 0);
  if (!Number.isInteger(minimum) || minimum < 0) throw new Error("Estoque mínimo inválido.");
  await database().batch([
    statement("INSERT INTO products (id,sku,name,category,unit,cost_cents,price_cents,supplier_id,min_stock,image_index,active) VALUES (?,?,?,?,?,?,?,?,?,0,1)", id, sku, name, category, unit, cost, price, input.supplierId ? String(input.supplierId) : null, minimum),
    ...(["PADRAO","VAREJO","ATACADO","REDE"].map((table)=>statement("INSERT INTO price_list_items (id,product_id,price_table,price_cents) VALUES (?,?,?,?)",`PL-${id}-${table}`,id,table,table==="ATACADO"?Math.round(price*.92):table==="REDE"?Math.round(price*.95):price))),
    audit(user, "product", id, "create", { sku, name, cost, price, minimum }),
  ]);
  return { id };
}

async function createPurchase(input: Record<string, unknown>, user: DemoUser) {
  const supplierId = cleanText(input.supplierId, "Fornecedor", 80);
  const items = Array.isArray(input.items) ? input.items as Array<Record<string, unknown>> : [];
  if (!items.length || items.length > 30) throw new Error("Inclua de 1 a 30 itens no pedido.");
  const id = `PO-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const expectedAt = cleanText(input.expectedAt, "Previsão de entrega", 20);
  const statements = [statement("INSERT INTO purchase_orders (id,supplier_id,status,ordered_at,expected_at,note,created_by) VALUES (?,?,'ordered',?,?,?,?)", id, supplierId, new Date().toISOString(), expectedAt, String(input.note ?? "Pedido de compra demonstrativo").slice(0, 300), user.id)];
  for (const item of items) {
    const productId = cleanText(item.productId, "Produto", 80);
    const quantity = positiveInt(item.quantity, "Quantidade", 10000);
    const product = await database().prepare("SELECT cost_cents FROM products WHERE id=? AND active=1").bind(productId).first<{ cost_cents: number }>();
    if (!product) throw new Error("Produto não encontrado ou inativo.");
    const costCents = product.cost_cents;
    statements.push(statement("INSERT INTO purchase_items (id,purchase_id,product_id,quantity_ordered,quantity_received,unit_cost_cents) VALUES (?,?,?,?,0,?)", crypto.randomUUID(), id, productId, quantity, costCents));
  }
  statements.push(audit(user, "purchase", id, "create", { supplierId, itemCount: items.length, expectedAt }));
  await database().batch(statements);
  return { id };
}

async function receivePurchase(input: Record<string, unknown>, user: DemoUser) {
  const purchaseId = cleanText(input.purchaseId, "Pedido de compra", 80);
  const warehouseId = cleanText(input.warehouseId, "Depósito", 80);
  const received = Array.isArray(input.items) ? input.items as Array<Record<string, unknown>> : [];
  if (!received.length) throw new Error("Informe as quantidades recebidas.");
  const receivedIds=received.map((entry)=>cleanText(entry.itemId,"Item da compra",80));
  if(new Set(receivedIds).size!==receivedIds.length) throw new Error("Cada item da compra pode aparecer uma vez por recebimento.");
  const purchase = await database().prepare(`SELECT po.*,s.payment_terms FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id WHERE po.id=?`).bind(purchaseId).first<{ supplier_id: string; status: string; payment_terms: number }>();
  if (!purchase || purchase.status === "received") throw new Error("Pedido inexistente ou já recebido por completo.");
  const statements: D1PreparedStatement[] = [];
  let payableCents = 0;
  for (const entry of received) {
    const itemId = cleanText(entry.itemId, "Item da compra", 80);
    const quantity = positiveInt(entry.quantity, "Quantidade recebida", 10000);
    const item = await database().prepare("SELECT * FROM purchase_items WHERE id=? AND purchase_id=?").bind(itemId, purchaseId).first<{ product_id: string; quantity_ordered: number; quantity_received: number; unit_cost_cents: number }>();
    if (!item || item.quantity_received + quantity > item.quantity_ordered) throw new Error("A quantidade recebida ultrapassa o saldo pendente do item.");
    const productId = item.product_id;
    const lotId = crypto.randomUUID();
    const lotCode = cleanText(entry.lotCode, "Código do lote", 40);
    const expiryDate = cleanText(entry.expiryDate, "Validade", 20);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || expiryDate <= new Date().toISOString().slice(0, 10)) throw new Error("Informe uma validade futura no formato correto.");
    statements.push(statement("INSERT INTO inventory_lots (id,product_id,warehouse_id,lot_code,expiry_date,received_at,quantity_on_hand,quantity_reserved,unit_cost_cents) VALUES (?,?,?,?,?,?,?,0,?)", lotId, productId, warehouseId, lotCode, expiryDate, new Date().toISOString(), quantity, item.unit_cost_cents));
    statements.push(statement("UPDATE purchase_items SET quantity_received=quantity_received+? WHERE id=? AND quantity_received+?<=quantity_ordered", quantity, itemId, quantity));
    statements.push(statement("INSERT INTO stock_movements (id,product_id,lot_id,warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", crypto.randomUUID(), productId, lotId, warehouseId, "purchase_receipt", quantity, purchaseId, `Recebimento ${lotCode}`, user.id, new Date().toISOString()));
    payableCents += quantity * item.unit_cost_cents;
  }
  const pending = await database().prepare("SELECT SUM(quantity_ordered-quantity_received) AS pending FROM purchase_items WHERE purchase_id=?").bind(purchaseId).first<{ pending: number }>();
  const receivedQty = received.reduce((sum, item) => sum + Number(item.quantity), 0);
  const status = (pending?.pending ?? 0) - receivedQty <= 0 ? "received" : "partial";
  const payableId = crypto.randomUUID();
  const due = daysFromToday(Number(purchase.payment_terms));
  statements.push(statement("UPDATE purchase_orders SET status=? WHERE id=?", status, purchaseId));
  statements.push(statement("INSERT INTO financial_entries (id,entry_type,status,supplier_id,purchase_id,due_date,amount_cents,paid_cents,description,created_at) VALUES (?,'payable','open',?,?,?, ?,0,?,?)", payableId, purchase.supplier_id, purchaseId, due, payableCents, `Recebimento da compra ${purchaseId}`, new Date().toISOString()));
  statements.push(audit(user, "purchase", purchaseId, "receive", { status, receivedQty, payableCents, warehouseId }));
  await database().batch(statements);
  return { id: purchaseId, status, payableId };
}

async function createSale(input: Record<string, unknown>, user: DemoUser) {
  const customerId = cleanText(input.customerId, "Cliente", 80);
  const customer = await database().prepare("SELECT price_table FROM customers WHERE id=? AND active=1").bind(customerId).first<{price_table:string}>();
  if (!customer) throw new Error("Cliente não encontrado ou inativo.");
  const items = Array.isArray(input.items) ? input.items as Array<Record<string, unknown>> : [];
  if (!items.length || items.length > 30) throw new Error("Inclua de 1 a 30 itens no pedido.");
  const discountPercent = Number(input.discountPercent ?? 0);
  const maxRow = await database().prepare("SELECT value FROM app_settings WHERE key=?").bind(user.role === "admin" ? "discount.admin.max" : "discount.sales.max").first<{ value: string }>();
  const maxDiscount = Number(maxRow?.value ?? (user.role === "admin" ? 15 : 5));
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > maxDiscount) throw new Error(`Desconto deve ser inteiro e não pode passar do limite deste perfil (${maxDiscount}%).`);
  const id = `SO-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const plans: Array<{ itemId: string; productId: string; quantity: number; unitPrice: number; allocations: Array<{ lotId: string; quantity: number }> }> = [];
  let subtotal = 0;
  for (const item of items) {
    const productId = cleanText(item.productId, "Produto", 80);
    const quantity = positiveInt(item.quantity, "Quantidade", 10000);
    const product = await database().prepare("SELECT price_cents FROM products WHERE id=? AND active=1").bind(productId).first<{ price_cents: number }>();
    if (!product) throw new Error("Produto não encontrado ou inativo.");
    const listPrice = await database().prepare("SELECT price_cents FROM price_list_items WHERE product_id=? AND price_table=?").bind(productId,customer.price_table).first<{price_cents:number}>();
    const unitPrice = listPrice?.price_cents ?? product.price_cents;
    const lots = await database().prepare("SELECT id,quantity_on_hand,quantity_reserved FROM inventory_lots WHERE product_id=? AND warehouse_id=? AND expiry_date>? ORDER BY expiry_date,received_at").bind(productId, String(input.warehouseId ?? "WH_MAIN"), new Date().toISOString().slice(0, 10)).all<{ id: string; quantity_on_hand: number; quantity_reserved: number }>();
    let remaining = quantity;
    const allocations: Array<{ lotId: string; quantity: number }> = [];
    for (const lot of lots.results ?? []) {
      const available = lot.quantity_on_hand - lot.quantity_reserved;
      if (available <= 0) continue;
      const allocated = Math.min(available, remaining);
      if (allocated > 0) allocations.push({ lotId: lot.id, quantity: allocated });
      remaining -= allocated;
      if (remaining === 0) break;
    }
    if (remaining > 0) throw new Error(`Saldo disponível insuficiente para o produto ${productId}. A reserva considera lotes válidos e o método FEFO.`);
    const itemId = crypto.randomUUID();
    plans.push({ itemId, productId, quantity, unitPrice, allocations });
    subtotal += quantity * unitPrice;
  }
  const discountCents = Math.round(subtotal * discountPercent / 100);
  const totalCents = subtotal - discountCents;
  const statements: D1PreparedStatement[] = [statement("INSERT INTO sales_orders (id,customer_id,status,created_at,due_date,discount_percent,subtotal_cents,discount_cents,total_cents,created_by) VALUES (?,?,'awaiting_separation',?,?,?,?,?,?,?)", id, customerId, new Date().toISOString(), daysFromToday(30), discountPercent, subtotal, discountCents, totalCents, user.id)];
  for (const plan of plans) {
    statements.push(statement("INSERT INTO sales_items (id,sale_id,product_id,quantity_ordered,quantity_picked,unit_price_cents) VALUES (?,?,?, ?,0,?)", plan.itemId, id, plan.productId, plan.quantity, plan.unitPrice));
    for (const allocation of plan.allocations) {
      statements.push(statement("UPDATE inventory_lots SET quantity_reserved=quantity_reserved+? WHERE id=? AND quantity_on_hand-quantity_reserved>=?", allocation.quantity, allocation.lotId, allocation.quantity));
      statements.push(statement("INSERT INTO sale_allocations (id,sale_item_id,lot_id,quantity_allocated,quantity_picked) VALUES (?,?,?, ?,0)", crypto.randomUUID(), plan.itemId, allocation.lotId, allocation.quantity));
    }
  }
  statements.push(statement("INSERT INTO financial_entries (id,entry_type,status,customer_id,sale_id,due_date,amount_cents,paid_cents,description,created_at) VALUES (?,'receivable','open',?,?,?,?,0,?,?)", crypto.randomUUID(), customerId, id, daysFromToday(30), totalCents, `Venda ${id}`, new Date().toISOString()));
  statements.push(statement("INSERT INTO fulfillment_events (id,sale_id,event_type,note,created_by,created_at) VALUES (?,?, 'order_created',?,?,?)", crypto.randomUUID(), id, "Pedido reservado para separação conforme FEFO", user.id, new Date().toISOString()));
  statements.push(audit(user, "sale", id, "create_and_reserve", { itemCount: plans.length, subtotal, discountPercent, discountCents, totalCents, method: "FEFO" }));
  await database().batch(statements);
  return { id, status: "awaiting_separation", totalCents };
}

async function executeAction(request: Request) {
  const user = await requireUser(request);
  const input = await request.json() as Record<string, unknown>;
  const action = cleanText(input.action, "Ação", 50);
  if (!allowed[action]?.includes(user.role)) throw Object.assign(new Error("Seu perfil não tem permissão para executar essa ação."), { status: 403 });
  if (action === "product.create") return createProduct(input, user);
  if (action === "purchase.create") return createPurchase(input, user);
  if (action === "purchase.receive") return receivePurchase(input, user);
  if (action === "sale.create") return createSale(input, user);

  if (action === "supplier.create") {
    const id = crypto.randomUUID();
    const name = cleanText(input.name, "Fornecedor");
    const terms = Number(input.paymentTerms ?? 14);
    const lead = Number(input.leadDays ?? 5);
    if (!Number.isInteger(terms) || terms < 0 || terms > 120 || !Number.isInteger(lead) || lead < 0 || lead > 90) throw new Error("Prazo de pagamento ou entrega inválido.");
    await database().batch([
      statement("INSERT INTO suppliers (id,name,document,email,phone,lead_days,payment_terms,active) VALUES (?,?,?,?,?,?,?,1)", id, name, cleanText(input.document,"CNPJ/CPF",30), cleanText(input.email,"E-mail",120), cleanText(input.phone,"Telefone",30), lead, terms),
      audit(user,"supplier",id,"create",{ name }),
    ]);
    return { id };
  }
  if (action === "customer.create") {
    const id = crypto.randomUUID();
    const name = cleanText(input.name, "Cliente");
    await database().batch([
      statement("INSERT INTO customers (id,name,document,email,phone,city,price_table,active) VALUES (?,?,?,?,?,?,?,1)", id, name, cleanText(input.document,"CNPJ/CPF",30), cleanText(input.email,"E-mail",120), cleanText(input.phone,"Telefone",30), cleanText(input.city,"Cidade",80), cleanText(input.priceTable ?? "PADRAO","Tabela",30)),
      audit(user,"customer",id,"create",{ name }),
    ]);
    return { id };
  }
  if (action === "warehouse.create") {
    const id = crypto.randomUUID();
    const code = cleanText(input.code,"Código",20).toUpperCase();
    const name = cleanText(input.name,"Depósito",100);
    await database().batch([
      statement("INSERT INTO warehouses (id,code,name,city,active) VALUES (?,?,?,?,1)", id, code, name, cleanText(input.city,"Cidade",80)),
      audit(user,"warehouse",id,"create",{ code,name }),
    ]);
    return { id };
  }
  if (action === "product.update") {
    const id = cleanText(input.id,"Produto",80);
    const price = moneyCents(input.price,"Preço");
    const old = await database().prepare("SELECT price_cents FROM products WHERE id=?").bind(id).first<{ price_cents:number }>();
    if (!old) throw new Error("Produto não encontrado.");
    await database().batch([
      statement("UPDATE products SET price_cents=? WHERE id=?", price,id),
      statement("UPDATE price_list_items SET price_cents=? WHERE product_id=? AND price_table IN ('PADRAO','VAREJO')",price,id),
      statement("UPDATE price_list_items SET price_cents=? WHERE product_id=? AND price_table='ATACADO'",Math.round(price*.92),id),
      statement("UPDATE price_list_items SET price_cents=? WHERE product_id=? AND price_table='REDE'",Math.round(price*.95),id),
      audit(user,"product",id,"price_update",{ before:old.price_cents, after:price }),
    ]);
    return { id };
  }
  if (action === "settings.update") {
    const key = cleanText(input.key,"Configuração",80);
    if (!["discount.sales.max","discount.admin.max","stock.nearExpiryDays"].includes(key)) throw new Error("Configuração não reconhecida.");
    const value = Number(input.value);
    const ceiling = key.startsWith("discount.") ? 20 : 120;
    if (!Number.isInteger(value) || value < 0 || value > ceiling) throw new Error(`O valor deve ser um inteiro entre 0 e ${ceiling}.`);
    await database().batch([
      statement("INSERT INTO app_settings (key,value,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at", key, String(value), user.id, new Date().toISOString()),
      audit(user,"setting",key,"update",{ value }),
    ]);
    return { key,value };
  }
  if (action === "settings.updateAll") {
    const values = [
      ["discount.sales.max", Number(input.salesDiscountMax), 20],
      ["discount.admin.max", Number(input.adminDiscountMax), 20],
      ["stock.nearExpiryDays", Number(input.nearExpiryDays), 120],
    ] as const;
    for (const [key,value,ceiling] of values) if (!Number.isInteger(value) || value < 0 || value > ceiling) throw new Error(`Valor inválido para ${key}.`);
    const statements = values.map(([key,value])=>statement("INSERT INTO app_settings (key,value,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at",key,String(value),user.id,new Date().toISOString()));
    statements.push(audit(user,"setting","operation_rules","update",Object.fromEntries(values.map(([key,value])=>[key,value]))));
    await database().batch(statements);
    return { updated:true };
  }
  if (action === "inventory.adjust") {
    const lotId = input.lotId ? cleanText(input.lotId,"Lote",80) : null;
    const productId = cleanText(input.productId,"Produto",80);
    const warehouseId = cleanText(input.warehouseId,"Depósito",80);
    const delta = Number(input.delta);
    const note = cleanText(input.note,"Justificativa",240);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 10000) throw new Error("Ajuste deve ser uma quantidade inteira diferente de zero.");
    const statements: D1PreparedStatement[] = [];
    if (delta > 0) {
      const targetLot = lotId ? await database().prepare("SELECT * FROM inventory_lots WHERE id=?").bind(lotId).first<Record<string, unknown>>() : null;
      if (lotId && !targetLot) throw new Error("Lote não encontrado.");
      if (targetLot && (targetLot.product_id!==productId || targetLot.warehouse_id!==warehouseId)) throw new Error("O lote selecionado pertence a outro produto ou depósito.");
      if (targetLot) statements.push(statement("UPDATE inventory_lots SET quantity_on_hand=quantity_on_hand+? WHERE id=?", delta, lotId));
      else {
        const expiryDate=cleanText(input.expiryDate,"Validade",20);
        if(!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)||expiryDate<=new Date().toISOString().slice(0,10)) throw new Error("A validade do novo lote deve ser futura.");
        statements.push(statement("INSERT INTO inventory_lots (id,product_id,warehouse_id,lot_code,expiry_date,received_at,quantity_on_hand,quantity_reserved,unit_cost_cents) SELECT ?,id,?,?,?, ?,?,0,cost_cents FROM products WHERE id=?", crypto.randomUUID(), warehouseId, cleanText(input.lotCode,"Novo lote",40), expiryDate, new Date().toISOString(), delta, productId));
      }
    } else {
      if (!lotId) throw new Error("Selecione um lote para uma baixa de estoque.");
      statements.push(statement("UPDATE inventory_lots SET quantity_on_hand=quantity_on_hand+? WHERE id=? AND quantity_on_hand+?>=quantity_reserved", delta, lotId, delta));
    }
    statements.push(statement("INSERT INTO stock_movements (id,product_id,lot_id,warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", crypto.randomUUID(), productId, lotId, warehouseId, "adjustment", delta, "AJUSTE", note, user.id, new Date().toISOString()));
    statements.push(audit(user,"inventory",lotId ?? productId,"adjustment",{ delta,note }));
    await database().batch(statements);
    return { id: lotId };
  }
  if (action === "inventory.transfer") {
    const productId = cleanText(input.productId,"Produto",80);
    const fromId = cleanText(input.fromWarehouseId,"Origem",80);
    const toId = cleanText(input.toWarehouseId,"Destino",80);
    if (fromId === toId) throw new Error("Origem e destino precisam ser diferentes.");
    let remaining = positiveInt(input.quantity,"Quantidade",10000);
    const lots = await database().prepare("SELECT * FROM inventory_lots WHERE product_id=? AND warehouse_id=? AND expiry_date>? AND quantity_on_hand>quantity_reserved ORDER BY expiry_date,received_at").bind(productId,fromId,new Date().toISOString().slice(0,10)).all<Record<string, unknown> & { id:string; quantity_on_hand:number; quantity_reserved:number; expiry_date:string; lot_code:string; unit_cost_cents:number }>();
    const moves: Array<{ lot: typeof lots.results[number]; qty:number }> = [];
    for (const lot of lots.results ?? []) {
      const qty = Math.min(remaining,lot.quantity_on_hand-lot.quantity_reserved);
      if (qty > 0) moves.push({lot,qty});
      remaining -= qty;
      if (!remaining) break;
    }
    if (remaining) throw new Error("Saldo livre insuficiente para transferir essa quantidade.");
    const statements: D1PreparedStatement[] = [];
    for (const {lot,qty} of moves) {
      statements.push(statement("UPDATE inventory_lots SET quantity_on_hand=quantity_on_hand-? WHERE id=? AND quantity_on_hand-?>=quantity_reserved",qty,lot.id,qty));
      statements.push(statement("INSERT INTO inventory_lots (id,product_id,warehouse_id,lot_code,expiry_date,received_at,quantity_on_hand,quantity_reserved,unit_cost_cents) VALUES (?,?,?,?,?,?,?,0,?)",crypto.randomUUID(),productId,toId,lot.lot_code,lot.expiry_date,new Date().toISOString(),qty,lot.unit_cost_cents));
      statements.push(statement("INSERT INTO stock_movements (id,product_id,lot_id,warehouse_id,from_warehouse_id,to_warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,'transfer',?,?,?, ?,?)",crypto.randomUUID(),productId,lot.id,fromId,fromId,toId,qty,"TRANSFERÊNCIA","Transferência entre depósitos",user.id,new Date().toISOString()));
    }
    statements.push(audit(user,"inventory",productId,"transfer",{fromId,toId,quantity:Number(input.quantity)}));
    await database().batch(statements);
    return { quantity:Number(input.quantity) };
  }
  if (action === "fulfillment.pick") {
    const saleId = cleanText(input.saleId,"Pedido",80);
    const picked = Array.isArray(input.items) ? input.items as Array<Record<string, unknown>> : [];
    const sale = await database().prepare("SELECT status FROM sales_orders WHERE id=?").bind(saleId).first<{status:string}>();
    if (!sale || !["awaiting_separation","picking"].includes(sale.status)) throw new Error("O pedido não está disponível para separação.");
    const lines = await database().prepare("SELECT * FROM sales_items WHERE sale_id=?").bind(saleId).all<{id:string;quantity_ordered:number}>();
    const statements: D1PreparedStatement[] = [];
    let divergence = false;
    for (const line of lines.results ?? []) {
      const entry = picked.find((item) => item.itemId === line.id);
      const qty = Number(entry?.quantity ?? line.quantity_ordered);
      if (!Number.isInteger(qty) || qty < 0 || qty > line.quantity_ordered) throw new Error("Quantidade conferida fora do intervalo permitido.");
      if (qty !== line.quantity_ordered) divergence = true;
      statements.push(statement("UPDATE sales_items SET quantity_picked=? WHERE id=?",qty,line.id));
      const allocations = await database().prepare("SELECT id,lot_id,quantity_allocated FROM sale_allocations WHERE sale_item_id=? ORDER BY id").bind(line.id).all<{id:string;lot_id:string;quantity_allocated:number}>();
      let remain = qty;
      for (const allocation of allocations.results ?? []) {
        const chosen = Math.min(remain,allocation.quantity_allocated);
        remain -= chosen;
        statements.push(statement("UPDATE sale_allocations SET quantity_picked=? WHERE id=?",chosen,allocation.id));
      }
    }
    const status = divergence ? "divergence_review" : "picked";
    const note = cleanText(input.note ?? (divergence ? "Divergência registrada na conferência." : "Conferência sem divergências."),"Observação",240);
    statements.push(statement("UPDATE sales_orders SET status=? WHERE id=?",status,saleId));
    statements.push(statement("INSERT INTO fulfillment_events (id,sale_id,event_type,note,created_by,created_at) VALUES (?,?,?,?,?,?)",crypto.randomUUID(),saleId,divergence?"divergence":"picked",note,user.id,new Date().toISOString()));
    statements.push(audit(user,"sale",saleId,"pick",{status,note,items:picked}));
    await database().batch(statements);
    return { id:saleId,status };
  }
  if (action === "fulfillment.ship") {
    const saleId = cleanText(input.saleId,"Pedido",80);
    const sale = await database().prepare("SELECT * FROM sales_orders WHERE id=?").bind(saleId).first<{status:string;discount_percent:number}>();
    if (!sale || !["picked","divergence_review"].includes(sale.status)) throw new Error("O pedido precisa estar conferido antes de concluir a expedição.");
    const allocations = await database().prepare("SELECT a.*,l.product_id,l.warehouse_id FROM sale_allocations a JOIN sales_items i ON i.id=a.sale_item_id JOIN inventory_lots l ON l.id=a.lot_id WHERE i.sale_id=?").bind(saleId).all<{id:string;lot_id:string;quantity_allocated:number;quantity_picked:number;product_id:string;warehouse_id:string}>();
    const items = await database().prepare("SELECT quantity_picked,unit_price_cents FROM sales_items WHERE sale_id=?").bind(saleId).all<{quantity_picked:number;unit_price_cents:number}>();
    const itemSubtotal = items.results.reduce((sum,item)=>sum+item.quantity_picked*item.unit_price_cents,0);
    const amount = itemSubtotal - Math.round(itemSubtotal*sale.discount_percent/100);
    const statements: D1PreparedStatement[] = [];
    for (const allocation of allocations.results ?? []) {
      statements.push(statement("UPDATE inventory_lots SET quantity_on_hand=quantity_on_hand-?,quantity_reserved=quantity_reserved-? WHERE id=? AND quantity_on_hand>=? AND quantity_reserved>=?",allocation.quantity_picked,allocation.quantity_allocated,allocation.lot_id,allocation.quantity_picked,allocation.quantity_allocated));
      if (allocation.quantity_picked > 0) statements.push(statement("INSERT INTO stock_movements (id,product_id,lot_id,warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",crypto.randomUUID(),allocation.product_id,allocation.lot_id,allocation.warehouse_id,"sale_dispatch",-allocation.quantity_picked,saleId,"Baixa após separação",user.id,new Date().toISOString()));
    }
    statements.push(statement("UPDATE sales_orders SET status='shipped',subtotal_cents=?,discount_cents=?,total_cents=? WHERE id=?",itemSubtotal,Math.round(itemSubtotal*sale.discount_percent/100),amount,saleId));
    statements.push(statement("UPDATE financial_entries SET amount_cents=?,status=CASE WHEN paid_cents>=? THEN 'paid' ELSE 'open' END WHERE sale_id=? AND entry_type='receivable'",amount,amount,saleId));
    statements.push(statement("INSERT INTO fulfillment_events (id,sale_id,event_type,note,created_by,created_at) VALUES (?,?, 'shipped',?,?,?)",crypto.randomUUID(),saleId,"Expedição concluída; saldo baixado e contas a receber ajustadas",user.id,new Date().toISOString()));
    statements.push(audit(user,"sale",saleId,"ship",{amount,allocations:allocations.results?.length ?? 0}));
    await database().batch(statements);
    return { id:saleId,status:"shipped",amount };
  }
  if (action === "finance.pay") {
    const entryId = cleanText(input.entryId,"Lançamento",80);
    const amount = moneyCents(input.amount,"Valor do pagamento");
    const entry = await database().prepare("SELECT * FROM financial_entries WHERE id=?").bind(entryId).first<{amount_cents:number;paid_cents:number}>();
    if (!entry || amount > entry.amount_cents-entry.paid_cents) throw new Error("O valor excede o saldo deste lançamento.");
    const paid = entry.paid_cents+amount;
    const status = paid >= entry.amount_cents ? "paid" : "partial";
    await database().batch([
      statement("UPDATE financial_entries SET paid_cents=?,status=?,paid_at=? WHERE id=?",paid,status,status==="paid"?new Date().toISOString():null,entryId),
      audit(user,"finance",entryId,"payment",{amount,paid,status}),
    ]);
    return { id:entryId,status,paidCents:paid };
  }
  throw new Error("Ação não reconhecida.");
}

async function handleGET(request: Request) {
  try {
    const path = new URL(request.url).pathname.split("/").filter(Boolean).at(-1);
    if (path === "session") return json({ user: await currentUser(request) });
    if (path === "state") return await state(request);
    return json({ error: "Rota não encontrada." },404);
  } catch (error) {
    const status = Number((error as {status?:number}).status ?? 500);
    return json({ error: error instanceof Error ? error.message : "Não foi possível carregar os dados." },status);
  }
}

async function handlePOST(request: Request) {
  try {
    const path = new URL(request.url).pathname.split("/").filter(Boolean).at(-1);
    if (path === "login") return await login(request);
    if (path === "logout") {
      const token = getCookie(request);
      if (token) await database().prepare("DELETE FROM auth_sessions WHERE token=?").bind(token).run();
      return json({ ok:true },200,{"Set-Cookie":`${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`});
    }
    if (path === "action") return json(await executeAction(request));
    return json({ error: "Rota não encontrada." },404);
  } catch (error) {
    const status = Number((error as {status?:number}).status ?? 400);
    return json({ error: error instanceof Error ? error.message : "Não foi possível concluir a ação." },status);
  }
}


export default {
  fetch(request: Request, env: ApiEnvironment) {
    if (request.method !== "GET" && request.method !== "POST") {
      return Response.json({ error: "Método não permitido." }, { status: 405, headers: { Allow: "GET, POST" } });
    }
    return requestEnvironment.run(env, () => request.method === "GET" ? handleGET(request) : handlePOST(request));
  },
};
