import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { OrderService } from '../../../core/services/order.service';
import { BookService } from '../../../core/services/book.service';  // ✅ أضف
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';

interface PurchasedBook {
  _id: string;
  name: string;
  author: string;
  price: number;
  discount: number;
  avgRating: number;
  ratingsCount: number;
  pdf?: {
    url: string;
    fileName: string;
  };
  cover?: {
    url: string;
  };
}

@Component({
  selector: 'app-my-library',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './my-library.html',
  styleUrls: ['./my-library.css']
})
// ✅ غيّر من MyLibrary إلى MyLibraryComponent
export class MyLibrary implements OnInit, OnDestroy {
  purchasedBooks: PurchasedBook[] = [];
  isLoading = false;
  isDownloading: { [key: string]: boolean } = {};
  error: string | null = null;
  currentPage = 1;
  limit = 12;
  totalBooks = 0;
  totalPages = 1;

  private destroy$ = new Subject<void>();

  constructor(
    private orderService: OrderService,
    private bookService: BookService,  // ✅ أضف
    private authService: AuthService,
    private router: Router,
    private toastService?: ToastService
  ) {}

  ngOnInit() {
    console.log('🔄 MyLibraryComponent initialized');

    const isAuthenticated = this.authService.isAuthenticated();
    console.log('🔐 Is Authenticated:', isAuthenticated);

    if (!isAuthenticated) {
      this.error = '❌ Please login to view your library';
      return;
    }

    this.loadPurchasedBooks();
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadPurchasedBooks() {
    this.isLoading = true;
    this.error = null;

    console.log('📥 Loading purchased books...');

    this.orderService.getOrderHistory(1, 100)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (response) => {
          console.log('✅ Orders loaded:', response);
          this.extractBooksFromOrders(response.data?.orders || []);
          this.isLoading = false;
        },
        error: (error) => {
          console.error('❌ Error loading library:', error);

          if (error.status === 401) {
            this.error = '❌ Authentication failed - Please login again';
            localStorage.removeItem('token');
            this.authService.clearAuthData();
          } else {
            this.error = error.error?.message || '❌ Failed to load your library';
          }

          this.isLoading = false;
        }
      });
  }

  private extractBooksFromOrders(orders: any[]) {
    const booksMap = new Map<string, PurchasedBook>();

    orders.forEach(order => {
      if (order.paymentStatus === 'Completed' && order.items) {
        order.items.forEach((item: any) => {
          if (item.type === 'ebook' && item.book) {
            const bookId = item.book._id || item.book;

            if (!booksMap.has(bookId)) {
              booksMap.set(bookId, {
                _id: bookId,
                name: item.book?.name || 'Unknown',
                author: item.book?.author || 'Unknown',
                price: item.price || 0,
                discount: item.discount || 0,
                avgRating: item.book?.avgRating || 0,
                ratingsCount: item.book?.ratingsCount || 0,
                pdf: item.book?.pdf,
                cover: item.book?.cover
              });
            }
          }
        });
      }
    });

    this.purchasedBooks = Array.from(booksMap.values());
    this.totalBooks = this.purchasedBooks.length;
    this.totalPages = Math.ceil(this.totalBooks / this.limit);

    console.log(`📊 Found ${this.purchasedBooks.length} books`);
  }

  // ✅ تحديث downloadBook لاستخدام BookService بدلاً من OrderService
downloadBook(book: PurchasedBook) {
  if (this.isDownloading[book._id]) return;
  this.isDownloading[book._id] = true;

  this.bookService.downloadBook(book._id)
    .subscribe({
      next: (response: any) => {
        // ✅ شوف إذا كانت الـ response JSON:
        if (response.data?.url) {
          // إذا كانت الـ response JSON - حمّل من الـ URL:
          const link = document.createElement('a');
          link.href = response.data.url;
          link.download = response.data.fileName || `${book.name}.pdf`;
          link.click();
          console.log('✅ Download started from URL');
        } else {
          // إذا كانت blob - استخدم مباشرة:
          const url = window.URL.createObjectURL(response);
          const link = document.createElement('a');
          link.href = url;
          link.download = `${book.name}.pdf`;
          link.click();
          window.URL.revokeObjectURL(url);
          console.log('✅ Downloaded successfully');
        }

        this.isDownloading[book._id] = false;
        if (this.toastService) {
          this.toastService.show('✅ PDF downloaded!', 'success');
        }
      },
      error: (error) => {
        console.error('❌ Download error:', error);
        this.isDownloading[book._id] = false;
      }
    });
}

  viewBookDetails(bookId: string) {
    console.log('👀 Viewing book details:', bookId);
    this.router.navigate(['/books', bookId]);
  }

  nextPage() {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      window.scrollTo(0, 0);
    }
  }

  prevPage() {
    if (this.currentPage > 1) {
      this.currentPage--;
      window.scrollTo(0, 0);
    }
  }

  get paginatedBooks(): PurchasedBook[] {
    const startIndex = (this.currentPage - 1) * this.limit;
    return this.purchasedBooks.slice(startIndex, startIndex + this.limit);
  }

  get hasNextPage(): boolean {
    return this.currentPage < this.totalPages;
  }

  get hasPrevPage(): boolean {
    return this.currentPage > 1;
  }
}
