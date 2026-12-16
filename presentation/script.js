document.addEventListener("DOMContentLoaded", () => {
    const slots = document.querySelectorAll(".media-slot");

    slots.forEach((slot) => {
        const media = slot.querySelector("img, video");
        if (!media) return;

        const src = media.getAttribute("src");
        if (!src || src.trim() === "") {
            slot.classList.add("is-empty");
            return;
        }

        const markLoaded = () => {
            slot.classList.remove("is-empty");
            slot.classList.add("is-loaded");
        };

        const markEmpty = () => {
            slot.classList.remove("is-loaded");
            slot.classList.add("is-empty");
        };

        if (media.tagName === "IMG") {
            if (media.complete && media.naturalWidth > 0) {
                markLoaded();
            } else {
                media.addEventListener("load", markLoaded);
                media.addEventListener("error", markEmpty);
            }
        } else if (media.tagName === "VIDEO") {
            media.addEventListener("loadeddata", markLoaded);
            media.addEventListener("error", markEmpty);
        }
    });
});