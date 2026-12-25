import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { BaseListPriceSync } from '../components/BaseListPriceSync';
import { BaseListTopUp } from '../components/BaseListTopUp';
import { OverPlanBanner } from '../components/OverPlanBanner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../components/ui/alert-dialog';
import { Input } from '../components/ui/input';
import { ApiError, apiService } from '../lib/api.service';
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

function useProducts(token: string | null, search: string) {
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
        const query = search ? `&search=${encodeURIComponent(search)}` : '';
        const data = await apiService.get<ProductListResponse>(
          `/products?limit=100${query}`,
          authToken,
        );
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
  }, [getFreshApiToken, reloadKey, search]);

  const saveCost = useCallback(
    async (id: number, costPrice: number) => {
      const authToken = await getFreshApiToken('products-update');
      await apiService.put(`/products/${id}`, { costPrice }, authToken);
      // Patch only the cost: the PUT response shape is not part of this page's contract.
      setProducts((rows) => rows?.map((p) => (p.id === id ? { ...p, costPrice } : p)) ?? rows);
    },
    [getFreshApiToken],
  );

  const removeProduct = useCallback(
    async (id: number) => {
      const authToken = await getFreshApiToken('products-remove');
      await apiService.delete(`/products/${id}`, authToken);
      // Refetch rather than filter: removing one can unfreeze another.
      reload();
    },
    [getFreshApiToken, reload],
  );

  return { products, total, error, saveCost, removeProduct, reload, reloadKey };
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

function RemoveProduct({
  product,
  onRemove,
}: {
  product: ProductRow;
  onRemove: (id: number) => Promise<void>;
}) {
  const [error, setError] = useState<unknown>(null);
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await onRemove(product.id);
    } catch (err: unknown) {
      setError(err);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={removing}
            aria-label={`Remove ${product.name}`}
          >
            Remove
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {product.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves your product list and scanning, and a base list top-up will not add it back.
              Past sales and write-offs stay in your reports. Scanning or uploading it again
              restores it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Remove product</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {error ? <RemoveError error={error} /> : null}
    </>
  );
}

function RemoveError({ error }: { error: unknown }) {
  // 409: open expiry entries stand in the way, so link to where they are cleared.
  const blocked = error instanceof ApiError && error.status === 409;
  return (
    <div role="alert" className="w-full text-sm text-semantic-critical">
      <p>{error instanceof Error ? error.message : 'Could not remove the product.'}</p>
      {blocked ? (
        <p className="flex gap-3">
          <Link to="/expiry-entries" className="underline">
            Expiry entries
          </Link>
          <Link to="/expired-items" className="underline">
            Expired items
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function ProductItem({
  product,
  onSave,
  onRemove,
}: {
  product: ProductRow;
  onSave: (id: number, cost: number) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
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
        <RemoveProduct product={product} onRemove={onRemove} />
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
  searching,
  onSave,
  onRemove,
}: {
  products: ProductRow[];
  total: number;
  searching: boolean;
  onSave: (id: number, cost: number) => Promise<void>;
  onRemove: (id: number) => Promise<void>;
}) {
  if (products.length === 0) {
    return searching ? <p className="text-sm">No products match.</p> : <EmptyState />;
  }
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
          <ProductItem key={product.id} product={product} onSave={onSave} onRemove={onRemove} />
        ))}
      </ul>
    </>
  );
}

function ProductSearch({ onSearch }: { onSearch: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form
      role="search"
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(text.trim());
      }}
    >
      <Input
        type="search"
        aria-label="Search products"
        placeholder="Name, barcode or SKU"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          // Emptying the box (including its clear button) returns the full list.
          if (event.target.value === '') onSearch('');
        }}
      />
      <Button type="submit" variant="outline">
        Search
      </Button>
    </form>
  );
}

export function ProductsPage({ token }: ProductsPageProps) {
  const [search, setSearch] = useState('');
  const { products, total, error, saveCost, removeProduct, reload, reloadKey } = useProducts(
    token,
    search,
  );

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
          <ProductSearch onSearch={setSearch} />
          {error ? (
            <p role="alert" className="text-sm text-semantic-critical">
              {error}
            </p>
          ) : null}
          {!error && products === null ? <p role="status">Loading products…</p> : null}
          {products !== null ? (
            <ProductList
              products={products}
              total={total}
              searching={search !== ''}
              onSave={saveCost}
              onRemove={removeProduct}
            />
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}

export default ProductsPage;
