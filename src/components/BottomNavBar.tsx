import React from 'react';
import {
  Home,
  LayoutGrid,
  PackageSearch,
  ShoppingBag,
  UserCircle2,
} from 'lucide-react';
import { StoreThemeMode } from '../types';

export type BottomNavTab =
  | 'home'
  | 'categories'
  | 'orders'
  | 'cart'
  | 'account';

interface BottomNavBarProps {
  activeTab: BottomNavTab;
  myOrdersCount: number;
  cartCount: number;
  cartPulseKey?: number;
  themeMode: StoreThemeMode;
  onSelectHome: () => void;
  onOpenCategories: () => void;
  onOpenMyOrders: () => void;
  onOpenCart: () => void;
  onOpenAccount: () => void;
}

export const BottomNavBar: React.FC<BottomNavBarProps> = ({
  activeTab,
  myOrdersCount,
  cartCount,
  cartPulseKey = 0,
  themeMode,
  onSelectHome,
  onOpenCategories,
  onOpenMyOrders,
  onOpenCart,
  onOpenAccount,
}) => {
  const isDark = themeMode === 'dark';

  const containerClass = isDark
    ? 'bg-[#111827] border-t border-white/10 text-slate-400'
    : 'bg-[#D81B60] border-t border-white/20 text-pink-100/85 shadow-[0_-4px_16px_rgba(0,0,0,0.14)]';

  const navItems: {
    id: BottomNavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    onClick: () => void;
  }[] = [
    {
      id: 'home',
      label: 'Home',
      icon: <Home className="w-5 h-5 stroke-[1.9]" />,
      onClick: onSelectHome,
    },
    {
      id: 'categories',
      label: 'Categories',
      icon: <LayoutGrid className="w-5 h-5 stroke-[1.9]" />,
      onClick: onOpenCategories,
    },
    {
      id: 'orders',
      label: 'My Orders',
      icon: <PackageSearch className="w-5 h-5 stroke-[1.9]" />,
      badge: myOrdersCount,
      onClick: onOpenMyOrders,
    },
    {
      id: 'cart',
      label: 'Cart',
      icon: <ShoppingBag className="w-5 h-5 stroke-[1.9]" />,
      badge: cartCount,
      onClick: onOpenCart,
    },
    {
      id: 'account',
      label: 'Account',
      icon: <UserCircle2 className="w-5 h-5 stroke-[1.9]" />,
      onClick: onOpenAccount,
    },
  ];

  return (
    <nav
      aria-label="Customer bottom navigation"
      className={`fixed bottom-0 inset-x-0 z-40 w-full max-w-full overflow-hidden border-t ${containerClass}`}
    >
      <div className="w-full max-w-4xl mx-auto px-1 sm:px-3 h-14 sm:h-15 grid grid-cols-5 items-center gap-0.5">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={isActive ? 'page' : undefined}
              className={`pointer-events-auto relative z-30 min-w-0 w-full flex flex-col items-center justify-center gap-0.5 min-h-[46px] h-12 px-0.5 rounded-lg transition-colors cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                isActive
                  ? isDark
                    ? 'text-[#F43397]'
                    : 'bg-white/15 text-white'
                  : 'hover:text-white'
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <span
                  key={
                    item.id === 'cart'
                      ? `bottom-cart-icon-${cartPulseKey}`
                      : item.id
                  }
                  className={`inline-flex items-center justify-center ${
                    item.id === 'cart' && cartPulseKey > 0
                      ? 'animate-cart-zoom text-[#FFE500]'
                      : ''
                  }`}
                >
                  {item.icon}
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    key={
                      item.id === 'cart'
                        ? `bottom-cart-badge-${cartPulseKey}`
                        : `${item.id}-badge`
                    }
                    className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow-2xs ${
                      isDark
                        ? item.id === 'cart'
                          ? 'bg-[#F43397] text-white'
                          : 'bg-gray-900 text-white'
                        : 'bg-white text-[#D81B60]'
                    } ${
                      item.id === 'cart' && cartPulseKey > 0
                        ? 'animate-cart-bounce'
                        : ''
                    }`}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[10px] leading-none truncate max-w-full ${
                  isActive ? 'font-bold' : 'font-medium'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
