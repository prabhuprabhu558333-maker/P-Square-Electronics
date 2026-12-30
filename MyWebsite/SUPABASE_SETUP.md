# Supabase setup (not deployed)

The implementation files are ready for Dashboard/CLI setup, but nothing has been deployed.

## 1. Confirm the project base URL

Use `https://PROJECT-REF.supabase.co`, not `https://PROJECT-REF.supabase.co/rest/v1/`.
The implementation assumes `https://igydwsdtyrizolilmwpr.supabase.co` based on the supplied project reference.
If that assumption is wrong, update `SUPABASE_URL` in `index.html` before deployment.

## 2. Configure a new admin password

Do not reuse or enter the previously exposed password. Generate a strong unique password in a trusted password manager and create an Argon2id/PBKDF2 verifier locally.

The supplied Edge Function expects PBKDF2-SHA-256, 310000 iterations, 32-byte output. This example prints values to the terminal; clear terminal output and do not paste the password or generated output into chat/source control:

```powershell
python -c "import base64,getpass,hashlib,os; p=getpass.getpass('New admin password: ').encode(); s=os.urandom(32); h=hashlib.pbkdf2_hmac('sha256',p,s,310000,32); print('ADMIN_PASSWORD_SALT='+base64.b64encode(s).decode()); print('ADMIN_PASSWORD_HASH='+base64.b64encode(h).decode())"
```

In Supabase Dashboard → Project Settings → Edge Functions → Secrets, configure:

- `ADMIN_USERNAME` = `svpcreations@webdeva`
- `ADMIN_PASSWORD_SALT` = generated base64 salt
- `ADMIN_PASSWORD_HASH` = generated base64 verifier
- `ADMIN_SESSION_SECRET` = a separate random 32-byte-or-longer secret

Do not configure the password itself as an Edge Function secret; only the salt/verifier are required.

## 3. Run the migration

Run `supabase/migrations/20261223140000_psquare_products.sql` in the Supabase SQL Editor. This:

- creates `psquare_products`;
- enables RLS;
- permits public reads only;
- creates public-read-only product image storage access;
- seeds default products only when IDs do not already exist.

The SQL deliberately creates no anonymous insert/update/delete policies. Any anonymous write policy must not be added.

## 4. Deploy and configure the function

Deploy `supabase/functions/admin-api` using Supabase CLI or Dashboard-supported function deployment. Ensure the function is deployed with JWT verification disabled only for custom-session validation; the function itself validates the signed short-lived session token for writes.

Edge Functions should have the hosted `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment values. Do not place the service-role key in `index.html` or source control.

## 5. Frontend configuration

`index.html` contains only the public project URL and publishable key, which are public browser configuration.

Before deployment, confirm the project base URL and publishable key are correct.

