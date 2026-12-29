import api from './api';

let razorpayScriptPromise;

function loadRazorpayScript() {
  if (window.Razorpay) return Promise.resolve();
  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Could not load Razorpay checkout. Check your connection and try again.'));
    };
    document.body.appendChild(script);
  });
  return razorpayScriptPromise;
}

export async function launchRazorpayCheckout(payment, user) {
  await loadRazorpayScript();
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay({
      key: payment.keyId,
      amount: payment.amount,
      currency: payment.currency,
      name: 'NovaCart',
      description: `Order #${payment.orderId}`,
      order_id: payment.providerOrderId,
      prefill: { name: user.name, email: user.email },
      theme: { color: '#b66a48' },
      handler: async (response) => {
        try {
          const { data } = await api.post('/payments/razorpay/verify', {
            orderId: payment.orderId,
            ...response
          });
          resolve(data);
        } catch (error) {
          reject(new Error(error.response?.data?.message || 'Payment verification failed.'));
        }
      },
      modal: {
        ondismiss: () => resolve({ cancelled: true, orderId: payment.orderId })
      }
    });
    checkout.on('payment.failed', (response) => {
      reject(new Error(response.error?.description || 'Payment failed. You can try again from your orders.'));
    });
    checkout.open();
  });
}
