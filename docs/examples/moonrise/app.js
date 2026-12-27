(() => {
  const {bloom} = window;
  const status = document.querySelector('[role=status]');
  const welcome = status.textContent;
  const buttons = [...document.querySelectorAll('button')];
  const saved = bloom?.state;
  const interactive = typeof bloom?.interact === 'function';
  let order;

  function render() {
    document.body.dataset.status = order?.status || '';
    document.body.dataset.drink = order?.drink || '';
    const waiting = order?.status === 'ordered';
    status.textContent = !order ? welcome :
      waiting ? 'Waiting for your ' + order.drink + '…' : 'Your ' + order.drink + ' is ready. See chat for the reply.';
    for (const button of buttons) {
      const pending = waiting && button.value === order.drink;
      button.disabled = !interactive || (waiting && !pending);
      button.setAttribute('aria-label', (pending ? 'Clear order for a ' : 'Order a ') + button.value);
      if (pending) button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
  }

  // Reopening the café restores the counter without resending an order.
  if (saved && Object.keys(saved).length) {
    if (!buttons.some(b=>b.value===saved.drink) || !['ordered','served'].includes(saved.status)) {
      status.textContent = 'Open the café version that saved this order in Versions.';
      document.querySelector('.menu').hidden = true;
      return;
    }
    order = {drink:saved.drink, status:saved.status};
  }
  render();
  if (!interactive) {
    status.textContent = 'Open Moonrise Café in Bloom to order.';
    return;
  }

  function update(next) {
    order = next;
    bloom.save(order || {});
    bloom.expose(order);
    render();
    return order;
  }

  for (const button of buttons) button.onclick = () => {
    if (order?.status === 'ordered') return update(null);
    const drink = button.value;
    if (bloom.interact('Ordered a ' + drink)) update({drink,status:'ordered'});
    else status.textContent = 'Tap a drink to send the order again.';
  };

  bloom.action('serveDrink', 'Serve the pending order. Use {drink:"cappuccino"} with the exact drink from app_read.', args => {
    if (order?.status !== 'ordered' || args?.drink !== order.drink) throw Error('Check the current order.');
    return update({drink:order.drink,status:'served'});
  });
})();
