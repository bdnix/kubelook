import { useEffect } from 'react';
import { clearToasts, toast, Toasts } from '../components/Toasts';

/** A success and a failure, as an action reports them. */
export function ToastSheet() {
  useEffect(() => {
    toast({ title: 'Restarted deployment web', message: 'Its 2 pods are being replaced.' });
    toast({
      title: 'Could not drain node-a1',
      message: 'Pod payment-gateway-84c6f is protected by a PodDisruptionBudget.',
      kind: 'error',
    });
    return clearToasts;
  }, []);
  return <Toasts />;
}
