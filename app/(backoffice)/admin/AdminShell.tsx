"use client";

import { ReactNode, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { IconType } from "react-icons";
import {
  FiHome,
  FiShoppingBag,
  FiPackage,
  FiGrid,
  FiTarget,
  FiTruck,
  FiMapPin,
  FiUsers,
  FiImage,
  FiStar,
  FiCreditCard,
  FiSettings,
  FiLogOut,
  FiExternalLink,
  FiChevronRight,
  FiUserCheck,
  FiTag,
  FiLayers,
  FiArchive,
  FiMenu,
  FiX,
} from "react-icons/fi";
import { supabase } from "@/lib/supabase";

type NavigationLink = {
  href: string;
  label: string;
  icon: IconType;
};

type NavigationGroup = {
  title: string;
  links: NavigationLink[];
};

const navigationGroups: NavigationGroup[] = [
  {
    title: "Accounting",
    links: [{ href: "/admin/finance", label: "KAB Finance", icon: FiCreditCard }, { href: "/admin/stock", label: "Kab-Stock", icon: FiCreditCard }],
  },
  {
    title: "Orders",
    links: [
      {
        href: "/admin/orders",
        label: "Shop Orders",
        icon: FiShoppingBag,
      },
      {
        href: "/admin/archived-orders",
        label: "Archived Orders",
        icon: FiArchive,
      },
    ],
  },
  {
    title: "Catalog",
    links: [
      {
        href: "/admin/products",
        label: "Products",
        icon: FiPackage,
      },
      {
        href: "/admin/categories",
        label: "Categories",
        icon: FiGrid,
      },
      {
        href: "/admin/brands",
        label: "Brands",
        icon: FiLayers,
      },
      {
        href: "/admin/concerns",
        label: "Concerns",
        icon: FiTarget,
      },
    ],
  },
  {
    title: "Content",
    links: [
      {
        href: "/admin/banners",
        label: "Banners",
        icon: FiImage,
      },
      {
        href: "/admin/reviews",
        label: "Reviews",
        icon: FiStar,
      },
      {
        href: "/admin/menu",
        label: "Menu Links",
        icon: FiMenu,
      },
    ],
  },
  {
    title: "Delivery",
    links: [
      {
        href: "/admin/delivery-orders/manage",
        label: "Delivery Orders",
        icon: FiTruck,
      },
      {
        href: "/admin/delivery-companies",
        label: "Delivery Companies",
        icon: FiMapPin,
      },
      {
        href: "/admin/drivers",
        label: "Drivers",
        icon: FiUsers,
      },
      {
        href: "/admin/delivery",
        label: "Fees & Areas",
        icon: FiSettings,
      },
    ],
  },
  {
    title: "Customers",
    links: [
      {
        href: "/admin/users",
        label: "Customers",
        icon: FiUserCheck,
      },
    ],
  },
  {
    title: "Promotions",
    links: [
      {
        href: "/admin/promotions",
        label: "Promotions",
        icon: FiTag,
      },
      {
        href: "/admin/coupons",
        label: "Coupons",
        icon: FiTag,
      },
    ],
  },
  {
    title: "Reports & Settings",
    links: [
      {
        href: "/admin",
        label: "Dashboard",
        icon: FiHome,
      },
      {
        href: "/admin/payment-settings",
        label: "Payment Settings",
        icon: FiCreditCard,
      },
    ],
  },
];

export default function AdminShell({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const [authState, setAuthState] = useState<
    "checking" | "authenticated"
  >("checking");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isLoginPage =
    pathname === "/admin/login" ||
    pathname?.startsWith("/admin/login/");

  // Single source of truth for admin access.
  // Every /admin/* page is wrapped by this shell, so guarding here
  // protects all current and future admin pages at once.
  // NOTE: this is a client-side UX guard only. The real data boundary
  // is Supabase RLS + disabling public sign-ups — do not rely on this
  // alone to protect data.
  useEffect(() => {
    // The login page must be reachable without a session.
    if (isLoginPage) {
      return;
    }

    let active = true;

    async function verifySession() {
      const { data: sessionData } =
        await supabase.auth.getSession();
      const accessToken =
        sessionData.session?.access_token;

      if (!accessToken) {
        router.replace("/admin/login");
        return;
      }

      const response = await fetch(
        "/api/admin/session",
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
          cache: "no-store",
        }
      );

      if (!active) return;

      if (!response.ok) {
        await supabase.auth.signOut();
        router.replace("/admin/login?error=unauthorized");
        return;
      }

      setAuthState("authenticated");
    }

    verifySession();

    // React to sign-out / token expiry (this tab or another tab).
    const { data: listener } =
      supabase.auth.onAuthStateChange(
        (_event, session) => {
          if (!active) return;

          if (!session) {
            setAuthState("checking");
            router.replace("/admin/login");
          }
        }
      );

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [isLoginPage, router]);

  const currentPageTitle = useMemo(() => {
    const allLinks = navigationGroups.flatMap(
      (group) => group.links
    );

    const currentLink = allLinks
      .filter((link) => {
        if (link.href === "/admin") {
          return pathname === "/admin";
        }

        return pathname?.startsWith(link.href);
      })
      .sort(
        (first, second) =>
          second.href.length - first.href.length
      )[0];

    return currentLink?.label || "Administration";
  }, [pathname]);

  function isActiveLink(href: string) {
    if (href === "/admin") {
      return pathname === "/admin";
    }

    return pathname?.startsWith(href);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace("/admin/login");
  }

  if (isLoginPage) {
    return <>{children}</>;
  }

  // Never render an admin page (or its data-fetching) until the
  // session is confirmed. Unauthenticated visitors are redirected
  // above, so they only ever see this state.
  if (authState === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f7f5] text-gray-500">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-green-600" />
          <p className="text-sm font-semibold">
            Verifying access…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-gray-900">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-50 hidden w-[278px] flex-col border-r border-gray-200 bg-[#0b1511] text-white lg:flex">
        {/* Brand */}
        <div className="border-b border-white/10 px-5 py-6">
          <Link
            href="/admin"
            className="flex items-center gap-3"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-green-500 text-xl font-black text-white shadow-lg shadow-green-950/30">
              K
            </div>

            <div>
              <p className="text-lg font-extrabold tracking-tight">
                KAB Pharma
              </p>

              <p className="mt-0.5 text-xs font-semibold text-gray-400">
                Administration
              </p>
            </div>
          </Link>
        </div>

        {/* Admin profile */}
        <div className="px-4 py-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500/15 text-lg font-extrabold text-green-400 ring-1 ring-green-500/25">
                A
              </div>

              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold text-white">
                  Administrator
                </p>

                <div className="mt-1 flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-green-400" />

                  <span className="text-xs font-semibold text-green-300">
                    Online
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 pb-5">
          <div className="space-y-5">
            {navigationGroups.map((group) => (
              <section key={group.title}>
                <p className="mb-2 px-3 text-[10px] font-extrabold uppercase tracking-[0.2em] text-gray-500">
                  {group.title}
                </p>

                <div className="space-y-1">
                  {group.links.map((link) => {
                    const active = isActiveLink(
                      link.href
                    );

                    const Icon = link.icon;

                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                          active
                            ? "bg-green-500 text-white shadow-lg shadow-green-950/20"
                            : "text-gray-300 hover:bg-white/[0.06] hover:text-white"
                        }`}
                      >
                        <Icon
                          className={`text-lg ${
                            active
                              ? "text-white"
                              : "text-gray-500 group-hover:text-green-400"
                          }`}
                        />

                        <span className="min-w-0 flex-1 truncate">
                          {link.label}
                        </span>

                        {active && (
                          <FiChevronRight className="shrink-0 text-sm" />
                        )}
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </nav>

        {/* Sidebar footer */}
        <div className="border-t border-white/10 p-4">
          <a
            href="/"
            target="_blank"
            rel="noreferrer"
            className="mb-2 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold text-gray-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <FiExternalLink className="text-lg text-gray-500" />
            <span>Open Website</span>
          </a>

          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-xl bg-red-500/10 px-3 py-3 text-left text-sm font-extrabold text-red-300 transition hover:bg-red-500/20 hover:text-red-200"
          >
            <FiLogOut className="text-lg" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Page area */}
      <div className="min-h-screen lg:pl-[278px]">
        {/* Desktop top bar */}
        <header className="sticky top-0 z-40 hidden h-[74px] items-center justify-between border-b border-gray-200 bg-white/95 px-8 backdrop-blur lg:flex">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-green-700">
              Admin Panel
            </p>

            <h1 className="mt-1 text-xl font-extrabold text-gray-900">
              {currentPageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-bold text-gray-700 transition hover:border-green-300 hover:text-green-700"
            >
              <FiExternalLink />
              View Store
            </a>

            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-green-100 font-extrabold text-green-700">
              A
            </div>
          </div>
        </header>

        {/* Mobile admin bar */}
        <header className="sticky top-0 z-40 flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3 lg:hidden">
          <Link
            href="/admin"
            className="flex items-center gap-3"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-600 font-extrabold text-white">
              K
            </div>

            <div>
              <p className="text-sm font-extrabold text-gray-900">
                KAB Admin
              </p>

              <p className="text-xs text-gray-500">
                {currentPageTitle}
              </p>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            className="rounded-xl bg-gray-100 px-4 py-2 text-sm font-extrabold text-gray-700"
          >
            <span className="inline-flex items-center gap-2">{mobileMenuOpen ? <FiX /> : <FiMenu />}{mobileMenuOpen ? "Close" : "Menu"}</span>
          </button>
        </header>

        {mobileMenuOpen && (
          <div className="fixed inset-x-0 bottom-0 top-[69px] z-30 overflow-y-auto bg-[#f4f7f5] px-4 py-5 lg:hidden">
            <nav className="mx-auto max-w-xl space-y-5 pb-8">
              {navigationGroups.map((group) => (
                <section key={group.title} className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
                  <p className="px-2 pb-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-gray-500">{group.title}</p>
                  <div className="space-y-1">
                    {group.links.map((link) => {
                      const Icon = link.icon;
                      const active = isActiveLink(link.href);
                      return <Link key={link.href} href={link.href} onClick={() => setMobileMenuOpen(false)} className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold ${active ? "bg-green-600 text-white" : "text-gray-700 hover:bg-green-50 hover:text-green-700"}`}><Icon className="text-lg" /><span>{link.label}</span></Link>;
                    })}
                  </div>
                </section>
              ))}
              <a href="/" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm font-bold text-gray-700"><FiExternalLink />Open Website</a>
              <button type="button" onClick={handleLogout} className="flex w-full items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-left text-sm font-extrabold text-red-700"><FiLogOut />Logout</button>
            </nav>
          </div>
        )}

        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
