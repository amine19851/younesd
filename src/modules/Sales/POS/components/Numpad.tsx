import React from 'react';
import { Delete } from 'lucide-react';

interface NumpadProps {
  value: string;
  onChange: (val: string) => void;
  onConfirm: () => void;
}

const Numpad: React.FC<NumpadProps> = ({ value, onChange, onConfirm }) => {
  const handleKey = (key: string) => {
    if (value.length < 10) {
      onChange(value + key);
    }
  };

  const handleBackspace = () => {
    onChange(value.slice(0, -1));
  };

  return (
    <div className="bg-gray-50 rounded-xl p-3 border border-gray-200" dir="ltr">
      <div className="h-12 bg-white rounded-lg mb-3 flex items-center justify-end px-4 border border-gray-300 text-2xl font-bold text-gray-800 shadow-inner">
        {value || '0'}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0'].map(key => (
          <button
            key={key}
            onClick={() => handleKey(key)}
            className="h-14 bg-white hover:bg-blue-50 border border-gray-200 rounded-lg text-xl font-semibold shadow-sm transition-colors text-gray-700"
          >
            {key}
          </button>
        ))}
        <button
          onClick={handleBackspace}
          className="h-14 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg flex items-center justify-center text-red-600 shadow-sm transition-colors"
        >
          <Delete size={24} />
        </button>
        <button
          onClick={onConfirm}
          className="col-span-3 h-14 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xl font-bold shadow-md transition-colors"
        >
          تأكيد
        </button>
      </div>
    </div>
  );
};

export default Numpad;
