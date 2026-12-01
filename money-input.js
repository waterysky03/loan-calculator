export function formatMoneyInput(event) {
  const input = event.target;
  if (!input.matches('input[data-money]') || event.isComposing) return;
  const before = input.value.slice(0, input.selectionEnd);
  const normalize = text => text.normalize('NFKC').replace(/[,\s]/g, '');
  const raw = normalize(input.value);
  const decimal = input.dataset.money === 'decimal';
  if (!(decimal ? /^\d*(?:\.\d*)?$/ : /^\d*$/).test(raw)) return;

  const [whole, fraction] = raw.split('.');
  input.value = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (fraction === undefined ? '' : '.' + fraction);
  const position = normalize(before).length;
  let caret = 0;
  let count = 0;
  while (caret < input.value.length && count < position) {
    if (input.value[caret++] !== ',') count++;
  }
  input.setSelectionRange(caret, caret);
}
