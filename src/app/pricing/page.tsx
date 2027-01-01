import { loadPricing, loadSiteContent } from "@/lib/site-content-server";
import { brandName } from "@/lib/site-content";
import Navbar from "@/components/landing/Navbar";
import Pricing from "@/components/landing/Pricing";
import FAQ from "@/components/landing/FAQ";
import Footer from "@/components/landing/Footer";
import WhatsAppFloat from "@/components/landing/WhatsAppFloat";
import { loadWidgetStarters } from "@/lib/conversation-starters-server";
import { widgetQuestions } from "@/lib/conversation-starters";

// Same content and the same prices as the section on the home page, loaded
// the same way. This page used to render Pricing with no props at all, so it
// showed whatever the component's own defaults were — a second price list
// nobody was maintaining.

export default async function PricingPage() {
  const [content, pricing] = await Promise.all([loadSiteContent(), loadPricing()]);

  const { landing } = content;
  const name = brandName(content.brand);
  // The questions set on the number, so the website's WhatsApp button
  // offers the same ones WhatsApp does.
  const questions = widgetQuestions(
    await loadWidgetStarters(content.brand.whatsappNumber),
    name
  );

  return (
    // The same light scope as the home page. Without it these components
    // render their light-tuned colours against the product's black.
    <main className="marketing marketing-canvas">
      <Navbar
        brand={content.brand}
        trialDays={pricing.trialDays}
        nav={landing.nav}
        banner={landing.banner}
        features={landing.features.show ? landing.features.items : []}
      />
      <div className={landing.banner.show && landing.banner.text.trim() ? "pt-[104px]" : "pt-[70px]"}>
        <Pricing
          tiers={pricing.tiers}
          trialDays={pricing.trialDays}
          salesNumber={content.brand.whatsappNumber}
          content={landing.pricing}
          productName={name}
        />
        <FAQ content={landing.faq} supportNumber={content.brand.whatsappNumber} productName={name} />
        <Footer brand={content.brand} trialDays={pricing.trialDays} content={landing.footer} />
      </div>
      <WhatsAppFloat number={content.brand.whatsappNumber} name={name} questions={questions} />
    </main>
  );
}
