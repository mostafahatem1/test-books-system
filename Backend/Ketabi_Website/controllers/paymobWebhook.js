import asyncHandler from '../utils/asyncHandler.js';
import { verifyPaymobHMAC, getPaymobTransaction } from '../config/paymobPayment.js';
import { Order } from '../models/Order.js';
import { paymentStatus, orderStatus, deliveryStatus, itemType } from '../utils/orderEnums.js';
import { sendEmail } from '../utils/sendEmail.js';
import User from '../models/User.js';
import Book from '../models/Book.js';
import Coupon from '../models/Coupon.js';
import AppError from '../utils/AppError.js';

const processedWebhooks = new Set();

export const handlePaymobCallback = async (req, res) => {
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🔔 PAYMOB WEBHOOK RECEIVED');
    console.log('⏰ Time:', new Date().toLocaleString());
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    try {
        // Extract callback data
        let callbackData;
        const receivedHmac = req.query.hmac || req.body?.hmac;

        // ✅ FIX: GET requests من الـ redirect بتاع Paymob - خليها simple
        if (req.method === 'GET') {
            // GET request من Paymob redirect - خذ الـ orderId من query
            const merchantOrderId = req.query.merchant_order_id;
            if (merchantOrderId) {
                console.log('📌 GET Request - Redirecting from Paymob');
                const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:4200';
                const redirectUrl = `${frontendUrl}/order-success?orderId=${merchantOrderId}&status=success`;
                return res.redirect(302, redirectUrl);
            }
            return res.status(200).json({ message: 'OK' });
        }

        // ✅ فقط POST requests لها verification
        if (req.method !== 'POST') {
            return res.status(200).json({ message: 'OK' });
        }

        if (!req.body?.obj) {
            console.error('❌ Missing POST body');
            return res.status(400).json({ error: 'Invalid POST data' });
        }

        callbackData = req.body.obj;

        console.log('📦 Request Method:', req.method);
        console.log('🔍 Callback Data Keys:', Object.keys(callbackData).slice(0, 10));

        if (!receivedHmac || !callbackData) {
            console.error('❌ Missing HMAC or callback data');
            return res.status(400).json({ error: 'Invalid callback data' });
        }

        // Verify HMAC
        const isValidHmac = verifyPaymobHMAC(callbackData, receivedHmac);
        if (!isValidHmac) {
            console.error('❌ Invalid HMAC signature');
            return res.status(401).json({ error: 'Invalid HMAC signature' });
        }

        console.log('✅ HMAC verified successfully');

        // Get merchant order ID
        const merchantOrderId = callbackData.order?.merchant_order_id;

        // Extract transaction details
        const transactionId = callbackData.id;
        const transactionSuccess = callbackData.success === true;
        const isPending = callbackData.pending === false;

        console.log('📌 Transaction ID:', transactionId);
        console.log('📌 Merchant Order ID:', merchantOrderId);
        console.log('📌 Success:', transactionSuccess);
        console.log('📌 Pending:', isPending);

        if (!merchantOrderId) {
            console.error('❌ Merchant Order ID is missing!');
            return res.status(400).json({ error: 'Merchant Order ID missing' });
        }

        // Idempotency check
        const idempotencyKey = `paymob_${transactionId}`;
        if (processedWebhooks.has(idempotencyKey)) {
            console.log('⚠️ Webhook already processed');
            const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:4200';
            const redirectUrl = `${frontendUrl}/order-success?orderId=${merchantOrderId}&status=success`;
            return res.redirect(302, redirectUrl);
        }

        // Find order
        const order = await Order.findOne({ orderNumber: merchantOrderId });
        if (!order) {
            console.error('❌ Order not found:', merchantOrderId);
            return res.status(404).json({ error: 'Order not found' });
        }

        console.log('✅ Order found:', order._id);
        console.log('📊 Current Payment Status:', order.paymentStatus);

        // Check if already paid
        if (order.paymentStatus === paymentStatus.COMPLETED) {
            console.log('⚠️ Order already paid');
            processedWebhooks.add(idempotencyKey);
            const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:4200';
            const redirectUrl = `${frontendUrl}/order-success?orderId=${order.orderNumber}&status=success`;
            return res.redirect(302, redirectUrl);
        }

        // Update transaction ID
        if (!order.transactionId) {
            order.transactionId = transactionId.toString();
        }

        // ✅ HANDLE PAYMENT SUCCESS
        if (transactionSuccess && isPending) {
            console.log('✅ Processing successful payment...');

            // Update order status
            order.paymentStatus = paymentStatus.COMPLETED;
            order.orderStatus = orderStatus.PROCESSING;

            // Update item payment statuses
            order.items.forEach(item => {
                item.paymentStatus = paymentStatus.COMPLETED;
            });

            // Handle ebook delivery
            const ebooksInOrder = order.items.filter(item => item.type === itemType.EBOOK);
            if (ebooksInOrder.length > 0) {
                console.log('📚 Processing ebooks...');
                const recipientEmail = order.isGift ? order.recipientEmail : order.userEmail;
                const recipient = await User.findOne({ email: recipientEmail });

                if (recipient) {
                    const bookIds = ebooksInOrder.map(item => item.book);
                    const existingLibraryIds = recipient.library.map(id => id.toString());
                    const newBookIds = bookIds.filter(id => !existingLibraryIds.includes(id.toString()));

                    if (newBookIds.length > 0) {
                        recipient.library.push(...newBookIds);
                        await recipient.save();
                        console.log('✅ Ebooks added to library');
                    }

                    ebooksInOrder.forEach(item => {
                        item.deliveryStatus = deliveryStatus.DELIVERED;
                    });

                    const bookTitles = await Book.find({ _id: { $in: bookIds } }).select('name');
                    await sendEmail({
                        to: recipientEmail,
                        subject: 'Your E-books are Ready!',
                        text: `Your e-books: ${bookTitles.map(b => b.name).join(', ')}`
                    });
                }
            }

            // Update coupon usage
            if (order.coupon && order.coupon !== 'No Coupon') {
                await Coupon.findOneAndUpdate(
                    { code: order.coupon },
                    { $inc: { numOfUsers: 1 } }
                );
                console.log('✅ Coupon usage updated');
            }

            await order.save();
            processedWebhooks.add(idempotencyKey);

            console.log('✅ Order updated successfully');
            console.log('📊 New Payment Status:', order.paymentStatus);
            console.log('📊 New Order Status:', order.orderStatus);

            // Send success email
            await sendEmail({
                to: order.userEmail,
                subject: 'Payment Successful',
                text: `Your payment for order ${order.orderNumber} was successful!`
            });

            console.log('🔄 Redirecting to frontend...');
            const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:4200';
            const redirectUrl = `${frontendUrl}/order-success?orderId=${order.orderNumber}&status=success`;
            console.log('🌐 Redirect URL:', redirectUrl);
            
            return res.redirect(302, redirectUrl);

        } else if (!isPending) {
            console.log('⏳ Payment pending');
            order.paymentStatus = paymentStatus.PENDING;
            await order.save();
            return res.status(200).json({ message: 'Payment pending' });

        } else {
            console.log('❌ Payment failed');
            order.paymentStatus = paymentStatus.FAILED;
            order.orderStatus = orderStatus.CANCELLED;

            // Restore stock
            for (const item of order.items) {
                if (item.type === itemType.PHYSICAL) {
                    await Book.updateOne(
                        { _id: item.book },
                        { $inc: { stock: item.quantity } }
                    );
                }
            }

            await order.save();
            processedWebhooks.add(idempotencyKey);

            await sendEmail({
                to: order.userEmail,
                subject: 'Payment Failed',
                text: `Payment for order ${order.orderNumber} failed.`
            });

            const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:4200';
            const redirectUrl = `${frontendUrl}/order-success?orderId=${order.orderNumber}&status=failed`;
            return res.redirect(302, redirectUrl);
        }

    } catch (error) {
        console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.error('❌ WEBHOOK ERROR:', error.message);
        console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        return res.status(500).json({ error: 'Internal server error' });
    }
};



export function cleanupProcessedWebhooks() {
    if (processedWebhooks.size > 10000) {
        processedWebhooks.clear();
    }
}