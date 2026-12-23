//! What the main window's WebView2 does beyond Tauri: it answers requests for https://wallet.digamber.in from the wallet built
//! into the app (wallet.rs), and it reports which pages opened and which could not be loaded, so the app shows its offline page.

use crate::wallet;
use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Environment, ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2_22,
    COREWEBVIEW2_WEB_ERROR_STATUS, COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT, COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
    COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET, COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
    COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED, COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE,
    COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
};
use webview2_com::{take_pwstr, NavigationCompletedEventHandler, WebResourceRequestedEventHandler};
use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use windows::Win32::UI::Shell::SHCreateMemStream;

const FILTER: &str = "https://wallet.digamber.in/*";

/// True when a finished navigation means the site is not there: no connection, or the server (or Cloudflare in front of it)
/// answered with an error page.
pub fn unreachable(success: bool, status: COREWEBVIEW2_WEB_ERROR_STATUS, http_status: i32) -> bool {
    if success {
        return false;
    }
    if http_status >= 500 {
        return true;
    }
    [
        COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET,
        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED,
        COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE,
        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT,
    ]
    .contains(&status)
}

/// Sets both up on the main window. `on_page` gets the address of each page: true when it opened, false when the site was not
/// there. A page that was only cancelled, or that the site itself refused, is not reported.
pub fn attach<F>(controller: ICoreWebView2Controller, env: ICoreWebView2Environment, on_page: F) -> windows::core::Result<()>
where
    F: Fn(Url, bool) + 'static,
{
    unsafe {
        let core = controller.CoreWebView2()?;
        let filter = HSTRING::from(FILTER);
        match core.cast::<ICoreWebView2_22>() {
            Ok(core22) => core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &filter,
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?,
            Err(_) => core.AddWebResourceRequestedFilter(&filter, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
        }

        let mut token = 0i64;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let request = args.Request()?;
                let mut uri = PWSTR::null();
                request.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                let mut method = PWSTR::null();
                request.Method(&mut method)?;
                let method = take_pwstr(method);
                let Ok(url) = Url::parse(&uri) else { return Ok(()) };
                let Some(page) = wallet::page(&url, &method) else { return Ok(()) };
                let stream = if page.body.is_empty() { None } else { SHCreateMemStream(Some(page.body)) };
                let response = env.CreateWebResourceResponse(stream.as_ref(), i32::from(page.status), &HSTRING::from(page.reason), &HSTRING::from(page.header_text()))?;
                args.SetResponse(&response)?;
                Ok(())
            })),
            &mut token,
        )?;

        let mut token = 0i64;
        core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let mut success = BOOL::default();
                args.IsSuccess(&mut success)?;
                let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                args.WebErrorStatus(&mut status)?;
                let mut http_status = 0i32;
                if let Ok(args2) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                    let _ = args2.HttpStatusCode(&mut http_status);
                }
                let opened = success.as_bool();
                if !opened && !unreachable(opened, status, http_status) {
                    return Ok(());
                }
                let mut source = PWSTR::null();
                sender.Source(&mut source)?;
                if let Ok(url) = Url::parse(&take_pwstr(source)) {
                    on_page(url, opened);
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}
