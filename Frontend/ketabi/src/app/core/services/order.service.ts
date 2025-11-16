import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { API_ENDPOINTS } from '../constants/api-endpoints';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

@Injectable({
  providedIn: 'root',
})
export class OrderService {
  private readonly base_url = `${API_ENDPOINTS.order}`;

  constructor(
    private http: HttpClient,
    private authService: AuthService
  ) {}

  // ✅ دالة مساعدة لـ get headers with token
  private getHeaders(): HttpHeaders {
    const token = this.authService.getAccessToken();

    console.log('🔑 Getting headers...');
    console.log('📌 Token:', token ? '✅ Found' : '❌ Missing');

    if (!token) {
      console.error('❌ No token available');
      throw new Error('Authentication required - No token found');
    }

    return new HttpHeaders({
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    });
  }

  // Create Order
  createOrder(payload: any): Observable<any> {
    const headers = this.getHeaders();
    console.log('📤 Creating order...');

    return this.http.post(`${this.base_url}`, payload, { headers });
  }

  // ✅ GET ORDER HISTORY - مع الـ headers الصحيحة
getOrderHistory(page: number = 1, limit: number = 10): Observable<any> {
  const token = this.authService.getAccessToken();

  const headers = new HttpHeaders({
    'Authorization': `Bearer ${token}`
  });

  // ✅ لا تضيف user parameter
  return this.http.get(`${this.base_url}/order-history`, {
    params: {
      page: page.toString(),
      limit: limit.toString()
      // ❌ أزل: user: this.authService.getCurrentUser()?.id
    },
    headers
  });
}


  // GET ORDER DETAILS
  getOrderDetails(orderId: string): Observable<any> {
    const headers = this.getHeaders();
    console.log('📥 Fetching order details:', orderId);

    return this.http.get(`${this.base_url}/${orderId}`, { headers });
  }

  // GET ALL ORDERS (Admin)
  getAllOrders(page: number = 1, limit: number = 10): Observable<any> {
    const headers = this.getHeaders();

    return this.http.get(`${this.base_url}`, {
      params: {
        page: page.toString(),
        limit: limit.toString()
      },
      headers
    });
  }

  
}
