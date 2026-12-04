// Month-based decoration, deliberately independent of lunar-calendar calculations.
export const holidays = [
  { id: 'christmas', label: '圣诞节', months: [12] },
  { id: 'spring', label: '春节', months: [1, 2] },
  { id: 'mid-autumn', label: '中秋节', months: [9] },
  { id: 'dragon-boat', label: '端午节', months: [6] },
  { id: 'halloween', label: '万圣节', months: [10] },
  { id: 'diwali', label: '排灯节', months: [11] },
];

export function holidayForMonth(month) {
  return holidays.find(holiday => holiday.months.includes(month));
}

export function bindHolidays() {
  const brand = document.querySelector('.toolbar .brand');
  if (!brand || document.querySelector('.holiday-background')) return;
  const background = document.createElement('img');
  background.className = 'holiday-background';
  background.alt = '';
  background.hidden = true;
  background.setAttribute('aria-hidden', 'true');
  brand.after(background);
  const position = new ResizeObserver(() => {
    background.style.left = `${brand.offsetLeft + brand.offsetWidth + 8}px`;
  });
  position.observe(brand);
  position.observe(brand.closest('.toolbar'));
  const hat = document.createElement('img');
  hat.className = 'holiday-hat';
  hat.src = './features/holidays/assets/santa-hat.svg';
  hat.alt = '';
  brand.append(hat);
  function render(id = 'auto') {
    const holiday = id === 'auto' ? holidayForMonth(new Date().getMonth() + 1) : holidays.find(item => item.id === id);
    document.documentElement.dataset.holiday = holiday?.id || '';
    background.hidden = !holiday;
    if (holiday) background.src = new URL(`./assets/${holiday.id}.png`, import.meta.url).href;
    else background.removeAttribute('src');
  }
  render();
  window.addEventListener('cafe-preview-holiday', event => render(event.detail));
}
