const express = require("express");
const axios = require("axios");
const app = express();

app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));

// ===================================
// TOKEN
// ===================================
const TOKEN = "ccae55834a1e1b89e76dcafb9ffb56198719c93d";

// ===================================
// COMMON HEADERS
// ===================================
const headers = {
  Authorization: `Bearer ${TOKEN}`,
  "Content-Type": "application/json"
};

// ===================================
// RETRY GET
// ===================================
async function fetchWithRetry(url, options = {}, retries = 3) {
  try {
    return await axios.get(url, options);
  } catch (err) {
    console.log("❌ API Error:", err.code || err.message);

    if (retries > 0) {
      console.log("🔁 Retrying...");
      await new Promise((res) => setTimeout(res, 1000));
      return fetchWithRetry(url, options, retries - 1);
    }

    throw err;
  }
}

// ===================================
// GET ORDER STATES (WORKING METHOD)
// ===================================
async function getStates() {
  const res = await axios.get(
    "https://api.moysklad.ru/api/remap/1.2/entity/customerorder/metadata",
    { headers }
  );

  // Different accounts return different structure
  if (res.data.states && res.data.states.rows) {
    return res.data.states.rows;
  }

  if (res.data.states) {
    return res.data.states;
  }

  if (res.data.rows) {
    return res.data.rows;
  }

  return [];
}

// ===================================
// HOME PAGE
// ===================================
app.get("/", async (req, res) => {
  try {
    let allOrders = [];
    let offset = 0;
    const LIMIT = 50;

    while (allOrders.length < 20) {
      const response = await fetchWithRetry(
        "https://api.moysklad.ru/api/remap/1.2/entity/customerorder",
        {
          headers,
          params: {
            expand: "agent,owner,state,store",
            limit: LIMIT,
            offset,
            order: "moment,desc"
          }
        }
      );

      const rows = response.data.rows;
      if (!rows || rows.length === 0) break;

      const allowed = [
        "NEW",
        "ACCEPTED",
        "READY TO DISPATCH"
      ];

      const filtered = rows.filter(order =>
        order.store?.name === "yuzhnie Varota" &&
        allowed.includes(order.state?.name)
      );

      allOrders.push(...filtered);
      offset += LIMIT;
    }

    const finalOrders = allOrders.slice(0, 20);

    const orders = await Promise.all(
      finalOrders.map(async (order) => {
        const posRes = await fetchWithRetry(
          `https://api.moysklad.ru/api/remap/1.2/entity/customerorder/${order.id}/positions`,
          { headers }
        );

        let totalQty = 0;

        posRes.data.rows.forEach(item => {
          totalQty += item.quantity;
        });

        return {
          id: order.id,
          name: order.name,
          counterparty: order.agent?.name || "-",
          owner: order.owner?.name || "-",
          status: order.state?.name || "-",
          totalQty,
          shippingAddress: order.shipmentAddress || "",
          date: order.moment
        };
      })
    );

    res.render("orders", { orders });

  } catch (err) {
    console.log(err.response?.data || err.message);
    res.render("orders", { orders: [] });
  }
});

// ===================================
// UPDATE STATUS
// ===================================
app.get("/update-status/:id/:status", async (req, res) => {
  try {
    const orderId = req.params.id;
    const wantedStatus = decodeURIComponent(req.params.status);

    const states = await getStates();

    console.log("Available States:", states);

    const selected = states.find(
      s =>
        s.name &&
        s.name.toLowerCase() === wantedStatus.toLowerCase()
    );

    if (!selected) {
      return res.send("Status not found in MoySklad");
    }

    await axios.put(
      `https://api.moysklad.ru/api/remap/1.2/entity/customerorder/${orderId}`,
      {
        state: {
          meta: selected.meta
        }
      },
      { headers }
    );

    res.redirect("/");

  } catch (err) {
    console.log("❌ STATUS UPDATE ERROR");
    console.log(err.response?.data || err.message);
    res.send("Failed to update status");
  }
});

// ===================================
// PACKING PAGE
// ===================================
app.get("/order/:id", async (req, res) => {
  try {
    const orderId = req.params.id;

    const orderRes = await fetchWithRetry(
      `https://api.moysklad.ru/api/remap/1.2/entity/customerorder/${orderId}`,
      { headers }
    );

    const shippingAddress = orderRes.data.shipmentAddress;
    const orderName = orderRes.data.name;

    const response = await fetchWithRetry(
      `https://api.moysklad.ru/api/remap/1.2/entity/customerorder/${orderId}/positions`,
      {
        headers,
        params: {
          expand: "assortment"
        }
      }
    );

    const items = response.data.rows.map(item => ({
      name: item.assortment?.name || "No name",
      quantity: item.quantity
    }));

    res.render("packing", {
      items,
      shippingAddress,
      orderName
    });

  } catch (err) {
    console.log(err.response?.data || err.message);
    res.send("Error loading packing list");
  }
});

// ===================================
// PORT
// ===================================
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("Server running on port " + PORT);
});