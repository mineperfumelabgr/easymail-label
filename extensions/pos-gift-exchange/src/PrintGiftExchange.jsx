import { h, render } from "preact";
import { useState } from "preact/hooks";

function PrintGiftExchange() {
  const [printing, setPrinting] = useState(false);

  async function print() {
    setPrinting(true);
    try {
      const orderId = encodeURIComponent(shopify.order.id);
      await shopify.printing.print(`/api/pos-gift-exchange?orderId=${orderId}`);
    } catch {
      shopify.toast.show("Unable to open Gift Exchange. Try again.");
    } finally {
      setPrinting(false);
    }
  }

  return h("s-button", { onClick: print, disabled: printing }, "Print Gift Exchange");
}

export default async function mount() {
  render(h(PrintGiftExchange), document.body);
}
