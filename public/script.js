
console.log("DTG BOTS Hosting Loaded!");

function selectPlan(plan) {
    const service = document.getElementById("service");

    if (service) {
        service.value = plan;
        document.getElementById("contact").scrollIntoView({
            behavior: "smooth"
        });
    }
}

const orderForm = document.getElementById("orderForm");

if (orderForm) {
    orderForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const order = {
            customer: document.getElementById("customer").value,
            discord: document.getElementById("discord").value,
            service: document.getElementById("service").value,
            requirements: document.getElementById("requirements").value
        };

        const message = document.getElementById("message");

        try {
            const response = await fetch("/api/orders", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(order)
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.error || "Order failed");
            }

            message.textContent =
                "Order submitted! Order ID: " + result.orderId;

            orderForm.reset();

        } catch (error) {
            message.textContent = error.message;
        }
    });
}

