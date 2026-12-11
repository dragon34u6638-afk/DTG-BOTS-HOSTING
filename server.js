
require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const dataFile = path.join(__dirname, "data.json");
const secretFile = path.join(__dirname, ".session-secret");
const serversFile = path.join(__dirname, "servers.json");

if (!process.env.ADMIN_USERNAME ||
    !process.env.ADMIN_PASSWORD ||
    process.env.ADMIN_PASSWORD.includes("CHANGE_THIS")) {
    console.error("Set your admin username and password in .env");
    process.exit(1);
}

if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(
        dataFile,
        JSON.stringify({ users: [], orders: [] }, null, 2)
    );
}

if (!fs.existsSync(secretFile)) {
    fs.writeFileSync(
        secretFile,
        crypto.randomBytes(32).toString("hex")
    );
}

function readData() {
    return JSON.parse(fs.readFileSync(dataFile, "utf8"));
}

function saveData(data) {
    fs.writeFileSync(dataFile, JSON.stringify(data, null, 2));
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    secret: fs.readFileSync(secretFile, "utf8"),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        maxAge: 86400000
    }
}));

function requireAdmin(req, res, next) {
    if (req.session.isAdmin !== true) {
        return res.status(401).json({
            message: "Admin login required."
        });
    }
    next();
}

function requireLogin(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({
            message: "Please login first."
        });
    }
    next();
}

// OWNER LOGIN
app.post("/api/admin/login", async (req, res) => {
    const { username, password } = req.body;

    const validUsername = username === process.env.ADMIN_USERNAME;
    const validPassword =
        typeof password === "string" &&
        password === process.env.ADMIN_PASSWORD;

    if (!validUsername || !validPassword) {
        return res.status(401).json({
            message: "Invalid admin login."
        });
    }

    req.session.regenerate(err => {
        if (err) {
            return res.status(500).json({
                message: "Login failed."
            });
        }

        req.session.isAdmin = true;

        res.json({
            message: "Owner login successful."
        });
    });
});

// ADMIN STATS
app.get("/api/admin/stats", requireAdmin, (req, res) => {
    const data = readData();

    res.json({
        customers: data.users.length,
        orders: data.orders.length,
        pending: data.orders.filter(
            order => order.status === "Pending"
        ).length
    });
});

// ADMIN ORDERS
app.get("/api/admin/orders", requireAdmin, (req, res) => {
    res.json(readData().orders);
});

// HOSTING SERVER REGISTRY
function readServers() {
    if (!fs.existsSync(serversFile)) {
        fs.writeFileSync(
            serversFile,
            JSON.stringify({ servers: [] }, null, 2)
        );
    }

    return JSON.parse(fs.readFileSync(serversFile, "utf8"));
}

app.get("/api/admin/servers", requireAdmin, (req, res) => {
    res.json(readServers().servers);
});

// REGISTER HOSTING SERVER
app.post("/api/admin/servers", requireAdmin, (req, res) => {
    const { name, type, plan, orderId } = req.body;

    const allowedTypes = [
        "Discord Bot",
        "Minecraft",
        "SA-MP/open.mp"
    ];

    if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof plan !== "string" ||
        !plan.trim() ||
        !allowedTypes.includes(type)
    ) {
        return res.status(400).json({
            message: "Enter a server name, valid hosting type and plan."
        });
    }

    let order = null;

    if (orderId) {
        order = readData().orders.find(item =>
            item.id === orderId &&
            item.status === "Approved" &&
            item.userId
        );

        if (!order) {
            return res.status(400).json({
                message: "Approved customer order not found."
            });
        }

        if (readServers().servers.some(
            item => item.orderId === orderId
        )) {
            return res.status(409).json({
                message: "A server is already linked to this order."
            });
        }
    }

    const data = readServers();

    const server = {
        id: crypto.randomUUID(),
        orderId: order ? order.id : null,
        userId: order ? order.userId : null,
        name: name.trim().slice(0, 60),
        type,
        plan: plan.trim().slice(0, 60),
        status: "Registered",
        createdAt: new Date().toISOString()
    };

    data.servers.push(server);

    fs.writeFileSync(
        serversFile,
        JSON.stringify(data, null, 2)
    );

    res.status(201).json({
        message: order
            ? "Server linked to customer successfully."
            : "Your own server registered successfully.",
        server
    });
});

// ======================================
// DTG RUNNER CONNECTION
// ======================================

const RUNNER_URL =
    process.env.RUNNER_URL || "http://127.0.0.1:4000";

async function runnerRequest(endpoint, options = {}) {
    if (
        !process.env.RUNNER_SECRET ||
        process.env.RUNNER_SECRET.length < 32
    ) {
        throw new Error("Runner authentication is not configured.");
    }

    const response = await fetch(RUNNER_URL + endpoint, {
        ...options,
        headers: {
            "Authorization": "Bearer " + process.env.RUNNER_SECRET,
            "Content-Type": "application/json",
            ...(options.headers || {})
        },
        signal: AbortSignal.timeout(8000)
    });

    const result = await response.json();

    if (!response.ok) {
        throw new Error(
            result.message || "Runner request failed."
        );
    }

    return result;
}

// GET LIVE RUNNER SERVERS
app.get(
    "/api/admin/runner/servers",
    requireAdmin,
    async (req, res) => {
        try {
            const servers = await runnerRequest("/api/servers");
            res.json(servers);
        } catch (error) {
            res.status(502).json({
                message: error.message
            });
        }
    }
);

// START / STOP / RESTART RUNNER SERVER
app.post(
    "/api/admin/runner/servers/:id/action",
    requireAdmin,
    async (req, res) => {
        const allowedIds = [
            "godfather-bot",
            "demo-bot"
        ];

        const { action } = req.body;

        if (!allowedIds.includes(req.params.id)) {
            return res.status(400).json({
                message: "Unknown runner server."
            });
        }

        if (!["start", "stop", "restart"].includes(action)) {
            return res.status(400).json({
                message: "Invalid action."
            });
        }

        try {
            const result = await runnerRequest(
                "/api/servers/" + req.params.id + "/action",
                {
                    method: "POST",
                    body: JSON.stringify({ action })
                }
            );

            res.json(result);
        } catch (error) {
            res.status(502).json({
                message: error.message
            });
        }
    }
);

// APPROVE OR REJECT CUSTOMER ORDERS
app.post(
    "/api/admin/orders/:id/status",
    requireAdmin,
    (req, res) => {
        const { status } = req.body;

        if (!["Approved", "Rejected"].includes(status)) {
            return res.status(400).json({
                message: "Invalid order status."
            });
        }

        const data = readData();

        const order = data.orders.find(
            item => item.id === req.params.id
        );

        if (!order) {
            return res.status(404).json({
                message: "Order not found."
            });
        }

        order.status = status;
        saveData(data);

        res.json({
            message: "Order " + status.toLowerCase() + " successfully.",
            order
        });
    }
);

// ADMIN LOGOUT
app.post("/api/admin/logout", requireAdmin, (req, res) => {
    req.session.destroy(() => {
        res.json({ message: "Logged out." });
    });
});

// CUSTOMER REGISTER
app.post("/api/register", async (req, res) => {
    try {
        const {
            username,
            discord,
            email,
            password
        } = req.body;

        if (
            !username ||
            !email ||
            typeof password !== "string" ||
            password.length < 8
        ) {
            return res.status(400).json({
                message: "Enter all required details. Password needs 8 characters."
            });
        }

        const data = readData();
        const normalizedEmail = email.toLowerCase().trim();

        if (data.users.some(
            user => user.email === normalizedEmail
        )) {
            return res.status(409).json({
                message: "Email already registered."
            });
        }

        data.users.push({
            id: crypto.randomUUID(),
            username,
            discord: discord || "",
            email: normalizedEmail,
            password: await bcrypt.hash(password, 12)
        });

        saveData(data);

        res.json({
            message: "Registration successful. Please login."
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Registration failed."
        });
    }
});

// CUSTOMER LOGIN
app.post("/api/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        const data = readData();

        const user = data.users.find(
            item => item.email ===
                String(email || "").toLowerCase().trim()
        );

        if (
            !user ||
            !(await bcrypt.compare(password || "", user.password))
        ) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        req.session.regenerate(err => {
            if (err) {
                return res.status(500).json({
                    message: "Login failed."
                });
            }

            req.session.userId = user.id;

            res.json({
                message: "Login successful."
            });
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Login failed."
        });
    }
});

// CURRENT CUSTOMER
app.get("/api/me", requireLogin, (req, res) => {
    const user = readData().users.find(
        item => item.id === req.session.userId
    );

    if (!user) {
        return res.status(404).json({
            message: "User not found."
        });
    }

    res.json({
        username: user.username,
        discord: user.discord,
        email: user.email
    });
});

// CUSTOMER HOSTING ORDER
app.post("/api/orders", requireLogin, async (req, res) => {
    try {
        const { customer, discord, service, plan, requirements } = req.body;

        if (!customer || !service || !plan) {
            return res.status(400).json({ message: "Enter name, service and plan." });
        }

        const data = readData();
        const order = {
            id: crypto.randomUUID(),
            userId: req.session.userId,
            customer,
            discord: discord || "",
            service,
            plan,
            requirements: requirements || "",
            status: "Pending",
            createdAt: new Date().toISOString()
        };

        data.orders.push(order);
        saveData(data);

        if (process.env.ORDER_WEBHOOK_URL) {
            try {
                const response = await fetch(process.env.ORDER_WEBHOOK_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        allowed_mentions: { parse: [] },
                        embeds: [{
                            title: "🆕 New Customer Order",
                            color: 3447003,
                            fields: [
                                { name: "Customer", value: String(order.customer).slice(0, 1024) },
                                { name: "Discord", value: String(order.discord || "Not provided").slice(0, 1024) },
                                { name: "Service", value: String(order.service).slice(0, 1024) },
                                { name: "Plan", value: String(order.plan).slice(0, 1024) },
                                { name: "Requirements", value: String(order.requirements || "None").slice(0, 1024) }
                            ],
                            timestamp: new Date().toISOString()
                        }]
                    })
                });

                if (!response.ok) console.error("Discord notification failed:", response.status);
            } catch (error) {
                console.error("Discord webhook error:", error.message);
            }
        }

        res.json({ message: "Order submitted successfully!" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Order failed." });
    }
});

// CUSTOMER ORDERS
app.get("/api/my-orders", requireLogin, (req, res) => {
    res.json(
        readData().orders.filter(
            order => order.userId === req.session.userId
        )
    );
});

// CUSTOMER SERVERS
app.get("/api/my-servers", requireLogin, (req, res) => {
    const data = readServers();

    const orders = readData().orders.filter(
        order =>
            order.userId === req.session.userId &&
            order.status === "Approved"
    );

    const servers = data.servers.filter(server =>
        orders.some(order => order.id === server.orderId)
    );

    res.json(servers);
});

// CUSTOMER LOGOUT
app.post("/api/logout", (req, res) => {
    req.session.destroy(() => {
        res.json({ message: "Logged out." });
    });
});

// WEBSITE STATUS
app.get("/api/status", (req, res) => {
    res.json({
        status: "online",
        website: "DTG BOTS HOSTING"
    });
});

// PROTECT OWNER PAGE
app.get("/admin.html", (req, res) => {
    if (req.session.isAdmin !== true) {
        return res.redirect("/admin-login.html");
    }

    res.sendFile(
        path.join(__dirname, "public", "admin.html")
    );
});

// STATIC WEBSITE
app.use(express.static(path.join(__dirname, "public")));

// START WEBSITE
app.listen(PORT, () => {
    console.log("==============================");
    console.log("DTG BOTS HOSTING");
    console.log("Website running on port " + PORT);
    console.log("Owner login system ready");
    console.log("DTG Runner connection enabled");
    console.log("==============================");
});
// DTG BOTS DISCORD BOT APPROVAL API
app.post("/api/bot/orders/:id/status", (req, res) => {
    const secret = process.env.BOT_API_SECRET;
    const provided = req.get("x-dtg-bot-secret");

    if (!secret || provided !== secret) {
        return res.status(401).json({
            message: "Unauthorized bot request."
        });
    }

    const { status } = req.body;

    if (!["Approved", "Rejected"].includes(status)) {
        return res.status(400).json({
            message: "Invalid order status."
        });
    }

    const data = readData();

    const order = data.orders.find(
        item => item.id === req.params.id
    );

    if (!order) {
        return res.status(404).json({
            message: "Order not found."
        });
    }

    if (order.status !== "Pending") {
        return res.status(409).json({
            message: "This order has already been processed."
        });
    }

    order.status = status;
    saveData(data);

    return res.json({
        message: "Order " + status.toLowerCase() + " successfully.",
        order
    });
});




// DTG BOTS DISCORD ORDER SUBMISSION API
app.post("/api/bot/orders", (req, res) => {
    const secret = process.env.BOT_API_SECRET;
    const provided = req.get("x-dtg-bot-secret") ||
        (req.get("authorization") || "").replace(/^Bearer\s+/i, "");

    if (!secret || provided !== secret) {
        return res.status(401).json({ message: "Unauthorized bot request." });
    }

    const { customer, discord, service, plan, requirements } = req.body;

    if (
        typeof customer !== "string" || !customer.trim() ||
        typeof service !== "string" || !service.trim() ||
        typeof plan !== "string" || !plan.trim()
    ) {
        return res.status(400).json({
            message: "Customer, service and plan are required."
        });
    }

    const data = readData();
    const order = {
        id: crypto.randomUUID(),
        userId: null,
        customer: customer.trim().slice(0, 100),
        discord: String(discord || "").slice(0, 100),
        service: service.trim().slice(0, 100),
        plan: plan.trim().slice(0, 100),
        requirements: String(requirements || "").slice(0, 2000),
        status: "Pending",
        createdAt: new Date().toISOString()
    };

    data.orders.push(order);
    saveData(data);

    res.status(201).json({
        message: "Discord hosting order submitted successfully.",
        order
    });
});
