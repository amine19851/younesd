import { useCallback } from 'react';
import { getApiBase, getApiToken } from '../../../../api/client';

// Using fetch to interact with the backend API
export function useSupplierAPI() {
  const getHeaders = useCallback(() => {
    const token = getApiToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, []);

  const fetchSuppliers = useCallback(async () => {
    const res = await fetch(`${getApiBase()}/api/suppliers`, {
      headers: getHeaders(),
    });
    if (!res.ok) throw new Error('Failed to fetch suppliers');
    return res.json();
  }, [getHeaders]);

  const createSupplier = useCallback(
    async (data: Record<string, unknown>) => {
      const res = await fetch(`${getApiBase()}/api/suppliers`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('Failed to create supplier');
      return res.json();
    },
    [getHeaders]
  );

  const updateSupplier = useCallback(
    async (id: string, data: Record<string, unknown>) => {
      const res = await fetch(`${getApiBase()}/api/suppliers/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('Failed to update supplier');
      return res.json();
    },
    [getHeaders]
  );

  const archiveSupplier = useCallback(
    async (id: string) => {
      const res = await fetch(`${getApiBase()}/api/suppliers/${id}/archive`, {
        method: 'PATCH',
        headers: getHeaders(),
      });
      if (!res.ok) throw new Error('Failed to archive supplier');
      return res.json();
    },
    [getHeaders]
  );

  return { fetchSuppliers, createSupplier, updateSupplier, archiveSupplier };
}
