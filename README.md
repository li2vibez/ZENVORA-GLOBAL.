# VELTRIX GLOBAL — Marketplace starter

This project is a multi-vendor marketplace starter with a customer storefront, customer accounts, seller applications, seller product management, an admin control room, an order database, a seller commission ledger, and Paystack checkout.

## What is included

- Responsive black / cream / gold storefront
- Search and category filtering across the requested product categories
- Customer registration, sign-in, sign-out and order history
- Shopping bag and delivery address form
- Seller applications with admin approval
- Approved sellers can add and remove products
- Admin can approve/reject sellers, update order delivery statuses, and record seller payouts
- Paystack transaction initialization, server-side verification and signed webhook handling
- SQLite storage for users, sellers, products, orders and seller earnings
- Optional SMTP email confirmation after successful payment

## Important limits — read before accepting real orders

This is a functional starter/MVP, not a fully audited production marketplace.

1. **Currency:** checkout is NGN only. A customer may enter an international delivery address, but international card acceptance depends on Paystack enabling it for your merchant account. International currencies, FX conversion, tax and customs are not implemented.
2. **Seller payouts:** the admin ledger calculates seller balances after the platform commission. It does not automatically transfer money to sellers. The admin must pay sellers through an approved bank/payment-provider process and then mark the ledger item paid. Automated split settlements need an approved provider product and a payout integration.
3. **Delivery:** customer address details are collected, but shipping prices, courier booking, tracking integrations and country restrictions are not configured.
4. **Email:** optional SMTP notifications require your own email provider credentials. WhatsApp notifications are not connected; they need an approved WhatsApp Business provider and templates.
5. **Security/hosting:** the default Express session store is for development only. Before a public launch, use a persistent session store, HTTPS, database backups, rate limiting, CSRF protection, secure secrets, privacy/terms/refund policies, and a security review. SQLite is suitable for a small starter deployment with persistent disk; a managed PostgreSQL database is better as the marketplace grows.
6. **Product images:** demo listings use sample remote images. Replace them with your own authorized product photos. Image upload/storage is not included; sellers currently enter an image URL.
7. **Admin access:** set `ADMIN_EMAIL` before deployment. Register the matching email address to receive the admin role. Do not share that email/password.

## Run locally

1. Install Node.js 20 or newer on a computer or cloud development environment.
2. Copy `.env.example` to `.env`.
3. Set a long random `SESSION_SECRET`, your `ADMIN_EMAIL`, and your Paystack secret key.
4. Install dependencies: `npm install`
5. Start: `npm start`
6. Open `http://localhost:3000`

You can inspect the storefront before configuring Paystack, but checkout will stay disabled until a valid secret key is configured.

## Paystack setup

- Create and verify your Paystack merchant account.
- Start with your test secret key while testing.
- Set `BASE_URL` to your deployed HTTPS website URL.
- Add the deployed `/api/paystack-webhook` endpoint in the Paystack dashboard.
- Test successful, failed, abandoned and duplicate webhook scenarios before going live.
- Only use the live secret key after your account and website are approved.

The server checks the payment status with Paystack and validates the webhook signature. Do not put your secret key in `public/app.js` or any browser code.

## Deployment outline

Deploy this Node project to a host that supports Node.js and persistent storage. Add all `.env.example` variables as server environment variables. Attach persistent storage for `data.sqlite`, use HTTPS, and set `BASE_URL` to the live domain. Do not upload `.env` or `data.sqlite` to a public repository.

## Categories

Fashion & Clothing, Electronics, Beauty & Skincare, Accessories, Home & Kitchen, Groceries, Sports & Fitness, Kids & Toys.

## Before launch checklist

- [ ] Replace demo products, descriptions, prices and images
- [ ] Confirm your business name and domain availability
- [ ] Configure Paystack test mode and test checkout
- [ ] Configure production database and persistent sessions
- [ ] Set up SMTP email and support contact
- [ ] Decide delivery countries, prices, returns and refund rules
- [ ] Create privacy policy, terms, seller agreement and prohibited-products policy
- [ ] Define seller verification and payout schedule
- [ ] Test seller/customer/admin flows on a phone
- [ ] Complete security and payment-provider review before going live
