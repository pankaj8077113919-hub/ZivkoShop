import React from 'react';
import { ArrowLeft, Heart, ShoppingBag, Trash2 } from 'lucide-react';
import { formatINR } from '../data/products';
import { Product } from '../types';
import { ProductVisual } from './ProductVisual';

interface WishlistModalProps {
  isOpen: boolean;
  products: Product[];
  onClose: () => void;
  onRemove: (productId: string) => void;
  onOpenProduct: (product: Product) => void;
  onMoveToCart: (product: Product) => void;
}

export const WishlistModal: React.FC<WishlistModalProps> = ({
  isOpen,
  products,
  onClose,
  onRemove,
  onOpenProduct,
  onMoveToCart,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="region"
      aria-label="Your Wishlist"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-2.5 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>
        <div className="flex items-center gap-1.5 min-w-0">
          <Heart className="w-4 h-4 fill-[#FFE500] text-[#FFE500] shrink-0" />
          <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
            Wishlist ({products.length})
          </h2>
        </div>
      </div>

      <div className="flex-1 w-full max-w-2xl mx-auto px-2.5 sm:px-5 py-4 pb-10 space-y-3 box-border overflow-x-hidden">
          {products.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-3 rounded-2xl bg-white border border-white/30 shadow-md">
              <div className="w-12 h-12 rounded-full bg-pink-50 text-[#D81B60] flex items-center justify-center mx-auto">
                <Heart className="w-6 h-6" />
              </div>
              <p className="font-display font-bold text-base text-[#231713]">
                Your wishlist is empty
              </p>
              <p className="text-xs text-[#795548] max-w-xs mx-auto">
                Tap the heart icon on any product to save it here for quick shopping later.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-5 rounded-lg bg-[#D81B60] hover:bg-[#C2185B] text-white text-xs font-bold"
              >
                Explore Products
              </button>
            </div>
          ) : (
            products.map((product) => {
              const thumb =
                product.colors?.[0]?.photos?.[0]?.url ||
                product.colors?.[0]?.image ||
                product.image ||
                product.images?.[0];
              return (
                <div
                  key={product.id}
                  className="p-3 rounded-xl bg-white border border-white/30 shadow-sm flex gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenProduct(product);
                    }}
                    className="w-20 h-20 rounded-lg overflow-hidden bg-[#F5EFE8] border border-[#E7DFD6] shrink-0"
                  >
                    <ProductVisual
                      product={product}
                      imageOverride={thumb || undefined}
                      fit="cover"
                      className="w-full h-full"
                    />
                  </button>

                  <div className="min-w-0 flex-1 flex flex-col">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProduct(product);
                      }}
                      className="text-left font-display font-bold text-xs sm:text-sm text-[#231713] line-clamp-2"
                    >
                      {product.title}
                    </button>

                    <div className="flex items-baseline gap-1.5 mt-1 tabular-nums">
                      <span className="font-bold text-sm text-[#231713]">
                        {formatINR(product.price)}
                      </span>
                      {product.mrp > product.price && (
                        <span className="text-[11px] text-[#8D6E63] line-through">
                          {formatINR(product.mrp)}
                        </span>
                      )}
                      {product.discountPercent > 0 && (
                        <span className="text-[11px] font-bold text-[#15803D]">
                          {product.discountPercent}% OFF
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-auto pt-2">
                      <button
                        type="button"
                        disabled={!product.inStock}
                        onClick={() => onMoveToCart(product)}
                        className="flex-1 h-8 px-2.5 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] disabled:opacity-45 text-[#FFFDF9] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <ShoppingBag className="w-3.5 h-3.5 text-[#FACC15]" />
                        <span>{product.inStock ? 'Add to Cart' : 'Out of Stock'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemove(product.id)}
                        aria-label={`Remove ${product.title} from wishlist`}
                        className="w-8 h-8 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
      </div>
    </div>
  );
};
