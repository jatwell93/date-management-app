import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { BaseListPriceSync } from '../components/BaseListPriceSync';
import { BaseListTopUp } from '../components/BaseListTopUp';
import { OverPlanBanner } from '../components/OverPlanBanner';
import { apiService } from '../lib/api.service';
import { useFreshApiToken } from '../hooks/useFreshApiToken';

interface ProductsPageProps {
  token: string | null;
}

interface ProductRow {
  id: number;
  name: string;
  barcode: string | null;
  sku: string | null;
  // Postgres numeric columns can arrive as strings.
  costPrice: number | string | null;
  baseListCostPrice?: number | string | null;
}

interface ProductListResponse {
  products: ProductRow[];
  total: number;
}

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A cost is an estimate until the store changes it from the imported figure. */
export function isEstimatedCost(product: ProductRow): boolean {
  const imported = toNumber(product.baseListCostPrice);
  return imported !== null && toNumber(product.costPrice) === imported;
}

function formatCost(value: number | string | null): string {
  const cost = toNumber(value);
  return cost === null ? '-' : currency.format(cost);
}

function useProducts(token: string | null) {
  const getFreshApiToken = useFreshApiToken(token);
  const [products, setProducts] = useState<ProductRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const authToken = await getFreshApiToken('products-list');
        const data = await apiService.get<ProductListResponse>('/products?limit=100', authToken);
        if (cancelled) return;
        setError(null);
        setProducts(data.products);
        setTotal(data.total);
      } catch (err: unknown) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Could not load products.');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [getFreshApiToken, reloadKey]);

  const saveCost = useCallback(
    async (id: number, costPrice: number) => {
      const authToken = await getFreshApiToken('products-update');
      await apiService.put(`/products/${id}`, { costPrice }, authToken);
      // Patch only the cost: the PUT response shape is not part of this page's contract.
      setProducts((rows) => rows?.map((p) => (p.id === id ? { ...p, costPrice } : p)) ?? rows);
    },
    [getFreshApiToken],
  );

  return { products, total, error, saveCost, reload, reloadKey };
}

function parseCost(text: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  return Number(text.trim());
}

function CostEditor({
  product,
  onSave,
}: {
  product: ProductRow;
  onSave: (id: number, cost: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = () => {
    setText(String(toNumber(product.costPrice) ?? ''));
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    const cost = parseCost(text);
    if (cost === null) {
      setError('Enter a cost such as 4.50.');
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      await onSave(product.id, cost);
      setEditing(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save the cost.');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={start}
        aria-label={`Edit cost of ${product.name}`}
      >
        Edit cost
      </Button>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <input
        aria-label={`Cost of ${product.name}`}
        value={text}
        inputMode="decimal"
        onChange={(event) => setText(event.target.value)}
        className="min-h-11 w-24 rounded-md border bg-background px-2 text-sm"
      />
      <Button size="sm" disabled={saving} onClick={() => void save()}>
        Save
      </Button>
      <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      {error ? (
        <span role="alert" className="text-sm text-semantic-critical">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function ProductItem({
  product,
  onSave,
}: {
  product: ProductRow;
  onSave: (id: number, cost: number) => Promise<void>;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b py-3 last:border-b-0">
      <div>
        <p className="font-medium">{product.name}</p>
        <p className="text-sm text-semantic-text-secondary">
          {product.barcode ?? product.sku ?? 'No barcode'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span>{formatCost(product.costPrice)}</span>
        {isEstimatedCost(product) ? <Badge variant="pending">Estimated</Badge> : null}
        <CostEditor product={product} onSave={onSave} />
      </div>
    </li>
  );
}

function EmptyState() {
  return (
    <p className="text-sm text-semantic-text-secondary">
      Your store has no products yet. Add the base list from the dashboard or upload your own
      catalogue.
    </p>
  );
}

function ProductList({
  products,
  total,
  onSave,
}: {
  products: ProductRow[];
  total: number;
  onSave: (id: number, cost: number) => Promise<void>;
}) {
  if (products.length === 0) return <EmptyState />;
  return (
    <>
      <p className="mb-2 text-sm text-semantic-text-secondary">
        {products.length < total
          ? `Showing the first ${products.length} of ${total} products.`
          : `${total} products.`}{' '}
        Costs marked Estimated come from the base list; edit one to replace the estimate.
      </p>
      <ul>
        {products.map((product) => (
          <ProductItem key={product.id} product={product} onSave={onSave} />
        ))}
      </ul>
    </>
  );
}

export function ProductsPage({ token }: ProductsPageProps) {
  const { products, total, error, saveCost, reload, reloadKey } = useProducts(token);

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>Products</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <OverPlanBanner token={token} refreshKey={reloadKey} />
          <BaseListPriceSync token={token} onSynced={reload} />
          <BaseListTopUp token={token} onToppedUp={reload} />
          {error ? (
            <p role="alert" className="text-sm text-semantic-critical">
              {error}
            </p>
          ) : null}
          {!error && products === null ? <p role="status">Loading products…</p> : null}
          {products !== null ? (
            <ProductList products={products} total={total} onSave={saveCost} />
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}

export default ProductsPage;
