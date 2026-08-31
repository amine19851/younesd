import { useCallback } from 'react';

// Using fetch to interact with the backend API
export function useSupplierAPI() {
  const fetchSuppliers = useCallback(async () => {
    const res = await fetch('/api/suppliers', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
    });
    if (!res.ok) throw new Error('Failed to fetch suppliers');
    return res.json();
  }, []);

  const createSupplier = useCallback(async (data: Record<string, unknown>) => {
    const res = await fetch('/api/suppliers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('Failed to create supplier');
    return res.json();
  }, []);

  const updateSupplier = useCallback(async (id: string, data: Record<string, unknown>) => {
    const res = await fetch(`/api/suppliers/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('Failed to update supplier');
    return res.json();
  }, []);

  const archiveSupplier = useCallback(async (id: string) => {
    const res = await fetch(`/api/suppliers/${id}/archive`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      },
    });
    if (!res.ok) throw new Error('Failed to archive supplier');
    return res.json();
  }, []);

  return { fetchSuppliers, createSupplier, updateSupplier, archiveSupplier };
}
