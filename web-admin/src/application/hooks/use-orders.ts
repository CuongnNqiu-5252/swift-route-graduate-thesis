'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Order, OrderStatus } from '@/domain/entities/order.entity';
import { orderRepository } from '@/infrastructure/repositories/order.repository';

export function useOrders(statusFilter?: OrderStatus) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRevision = useRef(0);

  const fetchOrders = useCallback(async () => {
    const request = ++requestRevision.current;
    setIsLoading(true);
    setError(null);
    try {
      const data = await orderRepository.getOrders({ status: statusFilter });
      if (request === requestRevision.current) setOrders(data);
    } catch (err) {
      if (request === requestRevision.current) setError(err instanceof Error ? err.message : 'Lỗi tải đơn hàng');
    } finally {
      if (request === requestRevision.current) setIsLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return fetchOrders();
    });

    if (typeof window === 'undefined') return;

    // Auto-refresh when an SSE real-time operational event arrives
    const handleRealtimeUpdate = () => {
      void fetchOrders();
    };
    window.addEventListener('swiftroute:realtime-update', handleRealtimeUpdate);

    return () => {
      active = false;
      requestRevision.current += 1;
      window.removeEventListener('swiftroute:realtime-update', handleRealtimeUpdate);
    };
  }, [fetchOrders]);

  return { orders, isLoading, error, refetch: fetchOrders };
}
