// #############################################################################
// #  FINAL SCRIPT v7 - With Full Payload Logging for Shopify Support          #
// #############################################################################

const crypto = require('crypto');

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).send('Method Not Allowed');
    }

    try {
        // --- Part 1: SECURITY - Verify SendOwl Webhook ---
        const sendowlSecretKey = process.env.SENDOWL_SECRET_KEY;
        const hmacHeader = req.headers['x-sendowl-hmac-sha256'];
        const body = await getRawBody(req);
        const calculatedHmac = crypto.createHmac('sha256', sendowlSecretKey).update(body).digest('base64');
        
        if (!crypto.timingSafeEqual(Buffer.from(hmacHeader), Buffer.from(calculatedHmac))) {
            return res.status(403).send('Authentication failed: Signature mismatch.');
        }

        // --- Part 2: PROCESS - Get data from SendOwl ---
        const orderData = JSON.parse(body);
        const buyerEmail = orderData.order.buyer_email;
        const fullName = orderData.order.buyer_name || 'New Customer';
        const nameParts = fullName.split(' ');
        const firstName = nameParts[0];
        const lastName = nameParts.slice(1).join(' ') || firstName;
        const productId = orderData.order.cart.cart_items[0].product.id;

        if (productId.toString() !== process.env.ACCESS_PRODUCT_ID) {
            return res.status(200).send('OK: Sale was for a different product.');
        }

        // --- Part 3: ACTION - Talk to Shopify API ---
        const shopifyApiToken = process.env.SHOPIFY_API_TOKEN;
        const shopifyStoreUrl = process.env.SHOPIFY_STORE_URL;
        const accessTag = process.env.SHOPIFY_ACCESS_TAG;

        const searchUrl = `https://${shopifyStoreUrl}/admin/api/2024-07/customers/search.json?query=email:${buyerEmail}`;
        const searchResponse = await fetch(searchUrl, {
            method: 'GET',
            headers: { 'X-Shopify-Access-Token': shopifyApiToken },
        });

        const searchData = await searchResponse.json();
        console.log(`Found ${searchData.customers.length} existing customer(s) for this email.`);

        if (searchData.customers.length > 0) {
            // Logic for updating existing customers
            const customer = searchData.customers[0];
            const customerId = customer.id;
            const existingTags = customer.tags.split(',').map(tag => tag.trim()).filter(Boolean);
            const newTags = [...new Set([...existingTags, accessTag])].join(', ');
            console.log(`Updating customer ${customerId} with new tags: ${newTags}`);

            const updateUrl = `https://${shopifyStoreUrl}/admin/api/2024-07/customers/${customerId}.json`;
            const updatePayload = { customer: { id: customerId, tags: newTags } };
            
            const updateResponse = await fetch(updateUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': shopifyApiToken },
                body: JSON.stringify(updatePayload),
            });

            if (!updateResponse.ok) {
                const errorBody = await updateResponse.text();
                console.error('Shopify API Error (Update):', errorBody);
                return res.status(500).send('Error: Failed to update customer in Shopify.');
            }
        } else {
            // ---- CREATE NEW CUSTOMER ----
            const createUrl = `https://${shopifyStoreUrl}/admin/api/2024-07/customers.json`;
            const createPayload = { 
                customer: { 
                    first_name: firstName, 
                    last_name: lastName,
                    email: buyerEmail, 
                    tags: accessTag,
                    verified_email: true,
                    send_email_invite: true 
                } 
            };
            
            // --- NEW DEBUG CODE TO LOG THE PAYLOAD ---
            console.log("Sending JSON Payload to Shopify:", JSON.stringify(createPayload, null, 2));
            // --- END OF NEW DEBUG CODE ---

            const createResponse = await fetch(createUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': shopifyApiToken },
                body: JSON.stringify(createPayload),
            });

            const requestId = createResponse.headers.get('x-request-id');
            const responseBody = await createResponse.json();
            console.log("Shopify X-Request-ID:", requestId);
            console.log("Shopify Response Body:", JSON.stringify(responseBody, null, 2));

            if (!createResponse.ok) {
                console.error('Shopify API Error (Create):', responseBody);
                return res.status(500).send('Error: Failed to create customer in Shopify.');
            }
        }
        
        return res.status(200).send('OK: User successfully processed in Shopify.');

    } catch (error) {
        console.error('An error occurred:', error);
        return res.status(500).send('Internal Server Error');
    }
};

async function getRawBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', err => reject(err));
    });
}
