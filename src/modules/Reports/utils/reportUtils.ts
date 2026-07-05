export const exportToCSV = (
  data: unknown[],
  filename: string,
  headers: { key: string; label: string }[]
) => {
  if (!data || !data.length) return;

  // Header row
  let csvContent = headers.map(h => `"${h.label}"`).join(',') + '\n';

  // Data rows
  data.forEach(row => {
    const rowObj = row as Record<string, unknown>;
    const rowValues = headers.map(h => {
      let value = rowObj[h.key];
      if (value === null || value === undefined) value = '';
      if (typeof value === 'string') {
        value = value.replace(/"/g, '""'); // Escape quotes
        return `"${value}"`;
      }
      return value;
    });
    csvContent += rowValues.join(',') + '\n';
  });

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// eslint-disable-next-line unused-imports/no-unused-vars
export const printReport = (elementId: string = 'report-content') => {
  window.print();
};
