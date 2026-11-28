type BindValue = string | number | null;

const digest = async (value: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const shiftDate = (days: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export async function seedDemo(db: D1Database, demoPassword: string) {
  if (!demoPassword || demoPassword.length < 16) throw new Error("A senha demonstrativa do Worker não foi configurada.");
  const existing = await db.prepare("SELECT key FROM seed_state WHERE key = 'demo-v3'").first();
  if (existing) return;

  const statements: D1PreparedStatement[] = [];
  const add = (sql: string, ...values: BindValue[]) => statements.push(db.prepare(sql).bind(...values));
  const passwordHash = await digest(`romaneio-demo-v1:${demoPassword}`);
  const now = new Date().toISOString();
  const users = [
    ["U_ADMIN", "admin", "Administrador", "admin"],
    ["U_BUY", "compras", "Camila Rocha", "compras"],
    ["U_STOCK", "estoque", "Rafael Nunes", "estoque"],
    ["U_SALES", "vendas", "Marina Alves", "vendas"],
    ["U_FIN", "financeiro", "Paulo Mendes", "financeiro"],
  ];
  for (const [id, email, name, role] of users) {
    add("INSERT OR IGNORE INTO users (id,email,password_hash,name,role,active) VALUES (?,?,?,?,?,1)", id, email, passwordHash, name, role);
    add("UPDATE users SET password_hash=? WHERE id=? AND email=?", passwordHash, id, email);
  }

  const supplierRows = [
    ["SUP_01", "Serra Alta Alimentos", "18.432.760/0001-20", "pedidos@serraalta.demo", "(83) 3221-1080", 4, 14],
    ["SUP_02", "Casa do Cuidado Distribuição", "41.205.886/0001-11", "comercial@casadocuidado.demo", "(83) 3021-6220", 6, 21],
    ["SUP_03", "Brava Bebidas e Mercearia", "22.914.775/0001-08", "vendas@bravabebidas.demo", "(83) 3332-9400", 3, 7],
    ["SUP_04", "Norte Limpo Higiene", "35.120.608/0001-47", "atendimento@nortelimpo.demo", "(81) 3218-7800", 5, 14],
  ];
  supplierRows.forEach((row) => add("INSERT OR IGNORE INTO suppliers (id,name,document,email,phone,lead_days,payment_terms,active) VALUES (?,?,?,?,?,?,?,1)", ...row as BindValue[]));

  const warehouseRows = [
    ["WH_MAIN", "CD-PB", "Centro de Distribuição Paraíba", "João Pessoa"],
    ["WH_EAST", "CD-LE", "Depósito Litoral Leste", "Campina Grande"],
  ];
  warehouseRows.forEach((row) => add("INSERT OR IGNORE INTO warehouses (id,code,name,city,active) VALUES (?,?,?,?,1)", ...row as BindValue[]));

  const customerRows = [
    ["CUS_01", "Mercantil Bom Vizinho", "08.491.722/0001-81", "compras@bomvizinho.demo", "(83) 3214-9900", "João Pessoa", "VAREJO"],
    ["CUS_02", "Rede Ponto do Bairro", "15.208.112/0001-20", "financeiro@pontodobairro.demo", "(83) 3321-4700", "Campina Grande", "REDE"],
    ["CUS_03", "Empório das Palmeiras", "27.882.306/0001-77", "pedidos@palmeiras.demo", "(83) 98762-4471", "Cabedelo", "VAREJO"],
    ["CUS_04", "Mercadinho São Bento", "32.675.110/0001-15", "contato@saobento.demo", "(83) 99918-2205", "Patos", "ATACADO"],
    ["CUS_05", "Conveniência Horizonte", "46.231.551/0001-92", "loja@horizonte.demo", "(83) 3247-6018", "Bayeux", "VAREJO"],
  ];
  customerRows.forEach((row) => add("INSERT OR IGNORE INTO customers (id,name,document,email,phone,city,price_table,active) VALUES (?,?,?,?,?,?,?,1)", ...row as BindValue[]));

  const productRows = [
    ["P_01", "ALM-CAF-500", "Café Serra Alta 500 g", "Mercearia", "pct", 1240, 1890, "SUP_01", 24, 0],
    ["P_02", "BEB-AGU-1500", "Água mineral com gás 1,5 L", "Bebidas", "fardo", 1890, 2790, "SUP_03", 18, 1],
    ["P_03", "LIM-DET-2L", "Detergente líquido cítrico 2 L", "Limpeza", "un", 930, 1490, "SUP_04", 20, 2],
    ["P_04", "ALM-AZE-500", "Azeite extravirgem 500 ml", "Mercearia", "un", 2190, 3290, "SUP_01", 12, 3],
    ["P_05", "ALM-MOL-340", "Molho de tomate rústico 340 g", "Mercearia", "cx", 980, 1590, "SUP_01", 22, 4],
    ["P_06", "ALM-BAT-120", "Batata ondulada 120 g", "Snacks", "cx", 1570, 2490, "SUP_01", 16, 5],
    ["P_07", "ALM-SAR-125", "Sardinha em óleo 125 g", "Mercearia", "cx", 2540, 3890, "SUP_01", 14, 6],
    ["P_08", "HIG-KIT-250", "Kit shampoo e sabonete", "Higiene", "kit", 1890, 2990, "SUP_02", 12, 7],
    ["P_09", "PET-RAC-10K", "Ração cães adultos 10 kg", "Pet", "sc", 4890, 6990, "SUP_02", 10, 8],
    ["P_10", "LAR-PAP-4R", "Papel toalha folha dupla 4 rolos", "Descartáveis", "pct", 1320, 2090, "SUP_04", 18, 9],
    ["P_11", "ALM-CHO-90", "Chocolate intenso 90 g", "Snacks", "cx", 2280, 3490, "SUP_01", 14, 10],
    ["P_12", "ALM-ARR-5K", "Arroz branco tipo 1 5 kg", "Mercearia", "sc", 2470, 3690, "SUP_01", 20, 11],
  ];
  productRows.forEach((row) => add("INSERT OR IGNORE INTO products (id,sku,name,category,unit,cost_cents,price_cents,supplier_id,min_stock,image_index,active) VALUES (?,?,?,?,?,?,?,?,?,?,1)", ...row as BindValue[]));
  for (const row of productRows) {
    const productId=String(row[0]);
    const base=Number(row[6]);
    for (const [table,price] of [["PADRAO",base],["VAREJO",base],["ATACADO",Math.round(base*.92)],["REDE",Math.round(base*.95)] ] as Array<[string,number]>) {
      add("INSERT OR IGNORE INTO price_list_items (id,product_id,price_table,price_cents) VALUES (?,?,?,?)",`PL-${productId}-${table}`,productId,table,price);
    }
  }

  const stock = [
    ["P_01", "WH_MAIN", "LOT-CAF-2511", shiftDate(120), 28, 0, 1240],
    ["P_02", "WH_MAIN", "LOT-AGU-2512", shiftDate(240), 48, 4, 1890],
    ["P_03", "WH_MAIN", "LOT-DET-2510", shiftDate(300), 34, 0, 930],
    ["P_04", "WH_MAIN", "LOT-AZE-2509", shiftDate(180), 18, 0, 2190],
    ["P_05", "WH_MAIN", "LOT-MOL-2507", shiftDate(25), 38, 3, 980],
    ["P_06", "WH_MAIN", "LOT-BAT-2511", shiftDate(75), 25, 0, 1570],
    ["P_07", "WH_MAIN", "LOT-SAR-2512", shiftDate(420), 27, 0, 2540],
    ["P_08", "WH_MAIN", "LOT-KIT-2510", shiftDate(500), 22, 0, 1890],
    ["P_09", "WH_MAIN", "LOT-RAC-2508", shiftDate(150), 15, 0, 4890],
    ["P_10", "WH_MAIN", "LOT-PAP-2512", shiftDate(700), 30, 0, 1320],
    ["P_11", "WH_MAIN", "LOT-CHO-2511", shiftDate(45), 29, 0, 2280],
    ["P_12", "WH_MAIN", "LOT-ARR-2510", shiftDate(300), 38, 0, 2470],
    ["P_01", "WH_EAST", "LOT-CAF-2510-E", shiftDate(95), 12, 0, 1190],
    ["P_03", "WH_EAST", "LOT-DET-2511-E", shiftDate(280), 10, 0, 930],
    ["P_06", "WH_EAST", "LOT-BAT-2512-E", shiftDate(18), 8, 0, 1570],
    ["P_11", "WH_EAST", "LOT-CHO-2512-E", shiftDate(60), 10, 0, 2280],
  ];
  stock.forEach((row, index) => {
    const [productId, warehouseId, lotCode, expiryDate, onHand, reserved, cost] = row;
    const lotId = `LOT_${String(index + 1).padStart(2, "0")}`;
    add("INSERT OR IGNORE INTO inventory_lots (id,product_id,warehouse_id,lot_code,expiry_date,received_at,quantity_on_hand,quantity_reserved,unit_cost_cents) VALUES (?,?,?,?,?,?,?,?,?)", lotId, productId, warehouseId, lotCode, expiryDate, shiftDate(-30), onHand, reserved, cost);
    add("INSERT OR IGNORE INTO stock_movements (id,product_id,lot_id,warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", `MV_OPEN_${index + 1}`, productId, lotId, warehouseId, "opening_balance", onHand + (productId === "P_01" ? 12 : 0), "SALDO-ABERTURA", "Saldo inicial demonstrativo", "U_ADMIN", new Date(Date.now() - 86400000 * 28).toISOString());
  });

  const historicalDate = new Date(Date.now() - 86400000 * 3).toISOString();
  add("INSERT OR IGNORE INTO sales_orders (id,customer_id,status,created_at,due_date,discount_percent,subtotal_cents,discount_cents,total_cents,created_by) VALUES (?,?,?,?,?,0,22680,0,22680,?)", "SO-HIST-01", "CUS_01", "shipped", historicalDate, shiftDate(-5), "U_SALES");
  add("INSERT OR IGNORE INTO sales_items (id,sale_id,product_id,quantity_ordered,quantity_picked,unit_price_cents) VALUES (?,?,?,?,?,?)", "SI-HIST-01", "SO-HIST-01", "P_01", 12, 12, 1890);
  add("INSERT OR IGNORE INTO stock_movements (id,product_id,lot_id,warehouse_id,movement_type,quantity,reference,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", "MV_HIST_01", "P_01", "LOT_01", "WH_MAIN", "sale_dispatch", -12, "SO-HIST-01", "Expedição histórica demonstrativa", "U_STOCK", historicalDate);
  add("INSERT OR IGNORE INTO financial_entries (id,entry_type,status,customer_id,sale_id,due_date,amount_cents,paid_cents,paid_at,description,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", "FIN-HIST-01", "receivable", "paid", "CUS_01", "SO-HIST-01", shiftDate(-5), 22680, 22680, shiftDate(-6), "Venda SO-HIST-01", historicalDate);

  const purchaseDate = new Date(Date.now() - 86400000 * 2).toISOString();
  add("INSERT OR IGNORE INTO purchase_orders (id,supplier_id,status,ordered_at,expected_at,note,created_by) VALUES (?,?,?,?,?,?,?)", "PO-DEMO-01", "SUP_01", "ordered", purchaseDate, shiftDate(2), "Reposição planejada de mercearia", "U_BUY");
  add("INSERT OR IGNORE INTO purchase_items (id,purchase_id,product_id,quantity_ordered,quantity_received,unit_cost_cents) VALUES (?,?,?,?,0,?)", "PI-DEMO-01", "PO-DEMO-01", "P_01", 30, 1240);
  add("INSERT OR IGNORE INTO purchase_items (id,purchase_id,product_id,quantity_ordered,quantity_received,unit_cost_cents) VALUES (?,?,?,?,0,?)", "PI-DEMO-02", "PO-DEMO-01", "P_12", 24, 2470);

  add("INSERT OR IGNORE INTO sales_orders (id,customer_id,status,created_at,due_date,discount_percent,subtotal_cents,discount_cents,total_cents,created_by) VALUES (?,?,?,?,?,0,15137,0,15137,?)", "SO-DEMO-01", "CUS_02", "awaiting_separation", new Date(Date.now() - 3600000).toISOString(), shiftDate(30), "U_SALES");
  add("INSERT OR IGNORE INTO sales_items (id,sale_id,product_id,quantity_ordered,quantity_picked,unit_price_cents) VALUES (?,?,?,?,0,?)", "SI-DEMO-01", "SO-DEMO-01", "P_02", 4, 2651);
  add("INSERT OR IGNORE INTO sales_items (id,sale_id,product_id,quantity_ordered,quantity_picked,unit_price_cents) VALUES (?,?,?,?,0,?)", "SI-DEMO-02", "SO-DEMO-01", "P_05", 3, 1511);
  add("INSERT OR IGNORE INTO sale_allocations (id,sale_item_id,lot_id,quantity_allocated,quantity_picked) VALUES (?,?,?,?,0)", "SA-DEMO-01", "SI-DEMO-01", "LOT_02", 4);
  add("INSERT OR IGNORE INTO sale_allocations (id,sale_item_id,lot_id,quantity_allocated,quantity_picked) VALUES (?,?,?,?,0)", "SA-DEMO-02", "SI-DEMO-02", "LOT_05", 3);
  add("INSERT OR IGNORE INTO financial_entries (id,entry_type,status,customer_id,sale_id,due_date,amount_cents,paid_cents,description,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", "FIN-DEMO-01", "receivable", "open", "CUS_02", "SO-DEMO-01", shiftDate(30), 15137, 0, "Venda SO-DEMO-01", new Date(Date.now() - 3600000).toISOString());
  add("INSERT OR IGNORE INTO fulfillment_events (id,sale_id,event_type,note,created_by,created_at) VALUES (?,?,?,?,?,?)", "FE-DEMO-01", "SO-DEMO-01", "order_created", "Pedido pronto para separação", "U_SALES", new Date(Date.now() - 3600000).toISOString());
  add("INSERT OR IGNORE INTO audit_logs (id,actor_id,entity_type,entity_id,action,details,created_at) VALUES (?,?,?,?,?,?,?)", "AUD-SEED-01", "U_ADMIN", "system", "DEMO", "seed", JSON.stringify({ version: "demo-v3" }), now);
  add("INSERT OR IGNORE INTO seed_state (key,created_at) VALUES ('demo-v3',?)", now);
  add("INSERT OR IGNORE INTO app_settings (key,value,updated_by,updated_at) VALUES (?,?,?,?)", "discount.sales.max", "5", "U_ADMIN", now);
  add("INSERT OR IGNORE INTO app_settings (key,value,updated_by,updated_at) VALUES (?,?,?,?)", "discount.admin.max", "15", "U_ADMIN", now);
  add("INSERT OR IGNORE INTO app_settings (key,value,updated_by,updated_at) VALUES (?,?,?,?)", "stock.nearExpiryDays", "30", "U_ADMIN", now);

  for (let offset=0;offset<statements.length;offset+=80) await db.batch(statements.slice(offset,offset+80));
}
