// The native product form submits the variant even when JavaScript is unavailable.
const selector = document.querySelector("#ProductVariant");

if (selector) {
  const price = document.querySelector("#ProductPrice");
  const comparePrice = document.querySelector("#ProductComparePrice");
  const image = document.querySelector("#ProductImage");
  const submit = selector.form.querySelector('button[name="add"]');

  selector.addEventListener("change", () => {
    const variant = selector.selectedOptions[0];
    submit.disabled = variant.disabled;
    submit.textContent = variant.disabled ? "Sold out" : "Add to cart";
    price.textContent = variant.dataset.price;
    comparePrice.textContent = variant.dataset.comparePrice ?? "";
    comparePrice.hidden = !variant.dataset.comparePrice;

    if (image && variant.dataset.image) {
      image.removeAttribute("srcset");
      image.src = variant.dataset.image;
      image.alt = variant.dataset.imageAlt;
    }
  });
}
