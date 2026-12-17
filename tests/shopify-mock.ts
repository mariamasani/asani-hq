// A stand-in for Shopify's Admin GraphQL API, for tests only: it answers the queries Aṣani HQ sends from a list of orders and products.
export type MockOrder = { id: string; name: string; createdAt: string; total: number; customer?: string; test?: boolean; cancelled?: boolean;
  financial?: string; fulfilment?: string; discounts?: number; refunds?: number; sourceName?: string;
  // the visit Shopify recorded before the order: undefined = none (no journey), 'pending' = still processing
  visit?: Record<string, any> | 'pending'; firstVisit?: Record<string, any>;
  // where it was sent: coordinates and/or a country code (none: no address, e.g. a shop sale)
  ship?: { lat?: number; lng?: number; country?: string };
  lines: { title: string; sku?: string; qty: number; price: number; productId?: string; image?: string }[] };
export type MockProduct = { id: string; title: string; image?: string; variants: { title: string; sku: string; stock: number }[] };

export function mockShopify(state: { orders: MockOrder[]; products: MockProduct[]; primaryDomain?: string; journeyError?: string; addressError?: string }, domain = 'asani-test.myshopify.com') {
  const real = globalThis.fetch;
  const node = (o: MockOrder) => ({
    id: o.id, name: o.name, createdAt: o.createdAt, cancelledAt: o.cancelled ? o.createdAt : null, test: !!o.test,
    displayFinancialStatus: o.financial || 'PAID', displayFulfillmentStatus: o.fulfilment || 'UNFULFILLED',
    currentTotalPriceSet: { shopMoney: { amount: String(o.total), currencyCode: 'GBP' } },
    totalDiscountsSet: { shopMoney: { amount: String(o.discounts || 0) } }, totalRefundedSet: { shopMoney: { amount: String(o.refunds || 0) } },
    customer: o.customer ? { displayName: o.customer } : null, discountCodes: [], sourceName: o.sourceName || 'web',
    subtotalPriceSet: { shopMoney: { amount: String(o.lines.reduce((a, l) => a + l.price * l.qty, 0) - (o.discounts || 0)) } },
    subtotalLineItemsQuantity: o.lines.reduce((a, l) => a + l.qty, 0),
    customerJourneySummary: o.visit === 'pending' ? { ready: false, firstVisit: null, lastVisit: null } : o.visit || o.firstVisit ? { ready: true, firstVisit: o.firstVisit || o.visit, lastVisit: o.visit || null } : null,
    lineItems: { nodes: o.lines.map(l => ({ title: l.title, sku: l.sku || null, quantity: l.qty, image: l.image ? { url: l.image } : null,
      product: l.productId ? { id: l.productId, featuredMedia: l.image ? { preview: { image: { url: l.image } } } : null } : null,
      originalTotalSet: { shopMoney: { amount: String(l.price * l.qty) } }, discountedTotalSet: { shopMoney: { amount: String(l.price * l.qty) } } })) },
  });
  const calls: string[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (u.hostname !== domain) return real(input, init);
    const body = JSON.parse(init?.body || '{}'); const q: string = body.query || '';
    calls.push(q);
    const reply = (data: any) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
    const newest = [...state.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (q.includes('products(first: 100')) return reply({ products: { nodes: state.products.map(p => ({ id: p.id, title: p.title, totalInventory: p.variants.reduce((a, v) => a + v.stock, 0),
      featuredMedia: p.image ? { preview: { image: { url: p.image } } } : null, variants: { nodes: p.variants.map(v => ({ title: v.title, sku: v.sku, inventoryQuantity: v.stock })) } })) } });
    if (q.includes('orders(first: 12')) return reply({ orders: { nodes: newest.slice(0, 12).map(node) } });
    if (q.includes('primaryDomain')) return reply({ shop: { primaryDomain: { host: (state as any).primaryDomain || domain } } });
    if (state.journeyError && q.includes('customerJourneySummary')) return new Response(JSON.stringify({ errors: [{ message: state.journeyError }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (q.includes('orders(first: 100')) {
      if (state.addressError) return new Response(JSON.stringify({ errors: [{ message: state.addressError }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      const m = String(body.variables?.q || '').match(/created_at:>='([^']+)'/);
      const addr = (o: MockOrder) => o.ship ? { latitude: o.ship.lat ?? null, longitude: o.ship.lng ?? null, countryCodeV2: o.ship.country ?? null } : null;
      return reply({ orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: newest.filter(o => !m || o.createdAt >= m[1])
        .map(o => ({ id: o.id, createdAt: o.createdAt, cancelledAt: o.cancelled ? o.createdAt : null, test: !!o.test, currentTotalPriceSet: { shopMoney: { amount: String(o.total), currencyCode: 'GBP' } }, shippingAddress: addr(o), billingAddress: null })) } });
    }
    if (/orders\(first: (50|250)/.test(q)) {
      const m = String(body.variables?.q || '').match(/created_at:>='([^']+)' AND created_at:<'([^']+)'/);
      const list = m ? newest.filter(o => o.createdAt >= m[1] && o.createdAt < m[2]) : newest;
      return reply({ orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: list.map(node) } });
    }
    return reply({});
  }) as any;
  return { calls, restore: () => { globalThis.fetch = real; } };
}
