import React, { ReactNode } from 'react';
import { Clock, User, LogOut, LogIn, Menu, Monitor } from 'lucide-react';

interface ShiftStatusBarProps {
  isShiftOpen: boolean;
  shiftOpenTime: string;
  cashierName: string;
  onToggleShift: () => void;
  onMenuClick: () => void;
  syncIndicator?: ReactNode;
}

const ShiftStatusBar: React.FC<ShiftStatusBarProps> = ({
  isShiftOpen,
  shiftOpenTime,
  cashierName,
  onToggleShift,
  onMenuClick,
  syncIndicator,
}) => {
  return (
    <div className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-4 shadow-sm shrink-0">
      <div className="flex items-center gap-6">
        <button
          onClick={onMenuClick}
          className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-700 transition-colors"
        >
          <Menu size={24} />
        </button>
        <div
          className={`flex items-center gap-2 font-semibold ${isShiftOpen ? 'text-green-600' : 'text-gray-500'}`}
        >
          <div
            className={`w-3 h-3 rounded-full ${isShiftOpen ? 'bg-green-500 animate-pulse' : 'bg-gray-400'}`}
          ></div>
          {isShiftOpen ? `وردية مفتوحة ${shiftOpenTime}` : 'لا توجد وردية'}
        </div>

        <div className="flex items-center gap-2 text-gray-600 font-medium border-r border-gray-200 pr-6">
          <User size={18} />
          {cashierName}
        </div>
      </div>

      <div className="flex items-center justify-center flex-1">{syncIndicator}</div>

      <div className="flex items-center gap-4">
        <button
          onClick={() => window.open('/customer-display', '_blank', 'width=1024,height=768')}
          className="flex items-center gap-2 px-3 py-2 rounded-lg font-bold text-sm bg-indigo-50 text-indigo-600 hover:bg-indigo-100 transition-colors"
          title="فتح شاشة عرض الزبون"
        >
          <Monitor size={18} />
          شاشة الزبون
        </button>
        <div className="flex items-center gap-2 text-gray-500 font-medium">
          <Clock size={18} />
          {new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
        </div>
        <button
          onClick={onToggleShift}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg font-bold text-sm transition-colors ${
            isShiftOpen
              ? 'bg-red-50 text-red-600 hover:bg-red-100'
              : 'bg-green-50 text-green-600 hover:bg-green-100'
          }`}
        >
          {isShiftOpen ? (
            <>
              <LogOut size={16} />
              إغلاق الوردية
            </>
          ) : (
            <>
              <LogIn size={16} />
              فتح الوردية
            </>
          )}
        </button>
      </div>
    </div>
  );
};

export default ShiftStatusBar;
