// Read-only installer preflight. Query Windows Restart Manager for this
// installation's files. Never close applications or match all java.exe processes.
#include <windows.h>
#include <restartmanager.h>
#include <shellapi.h>
#include <string>
#include <vector>

static DWORD checkDirectory(const std::wstring& root, bool nsis) {
    if (root.empty() || root == L".") return ERROR_INVALID_PARAMETER;
    std::vector<std::wstring> files;
    for (auto name : {
        L"Slime Diagnostics.exe", L"SlimeVR Diagnostics.exe", L"Tracker Diagnostics.exe",
        L"resources\\app.asar", L"resources\\slimevr.jar",
        L"resources\\jre\\bin\\java.exe", L"resources\\jre\\bin\\javaw.exe",
        L"resources\\jre\\bin\\server\\jvm.dll", L"resources\\SlimeVR-Bindings-Provider.exe",
        L"Uninstall.exe"
    }) {
        const bool uninstaller = lstrcmpiW(name, L"Uninstall.exe") == 0;
        if (uninstaller && !nsis) continue;
        auto path = root + L"\\" + name;
        const auto attributes = GetFileAttributesW(path.c_str());
        if (attributes == INVALID_FILE_ATTRIBUTES) {
            const auto error = GetLastError();
            if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) continue;
            return error;
        }
        if (uninstaller) {
            if (attributes & (FILE_ATTRIBUTE_READONLY | FILE_ATTRIBUTE_DIRECTORY |
                              FILE_ATTRIBUTE_REPARSE_POINT)) return ERROR_ACCESS_DENIED;
            // Ask Windows for delete access without marking the file for deletion.
            // Fail before removing the application if a handle denies delete sharing.
            const auto handle = CreateFileW(path.c_str(), DELETE,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
            if (handle == INVALID_HANDLE_VALUE) return GetLastError();
            CloseHandle(handle);
        }
        files.push_back(path);
    }
    if (files.empty()) return ERROR_SUCCESS;

    std::vector<LPCWSTR> names;
    for (const auto& path : files) names.push_back(path.c_str());
    DWORD session = 0;
    WCHAR key[CCH_RM_SESSION_KEY + 1] = {};
    DWORD result = RmStartSession(&session, 0, key);
    if (result != ERROR_SUCCESS) return result;
    result = RmRegisterResources(session, static_cast<UINT>(names.size()),
                                 names.data(), 0, nullptr, 0, nullptr);
    if (result == ERROR_SUCCESS) {
        UINT needed = 0, count = 0;
        DWORD reasons = 0;
        result = RmGetList(session, &needed, &count, nullptr, &reasons);
        if (result == ERROR_MORE_DATA || needed != 0)
            result = ERROR_SHARING_VIOLATION;
    }
    RmEndSession(session);
    return result;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    int argc = 0;
    auto args = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!args || argc < 2) return ERROR_INVALID_PARAMETER;
    const DWORD result = checkDirectory(args[1], argc == 2);
    // NSIS provides its own localized notification. MSI supplies its UI level.
    if (result && argc == 3 && _wtoi(args[2]) >= 4) {
        const bool zh = PRIMARYLANGID(GetUserDefaultUILanguage()) == LANG_CHINESE;
        std::wstring message;
        if (result == ERROR_SHARING_VIOLATION) {
            message = zh
                ? L"安装文件仍被占用。请从托盘退出 Slime Diagnostics，等后台服务结束后重试。"
                : L"Program files are in use. Quit Slime Diagnostics from the tray and wait for the server to exit before retrying.";
        } else {
            message = zh
                ? L"无法检查程序文件占用情况。请检查安装目录权限和安全软件的拦截记录。错误码 "
                : L"Unable to check program files. Check folder permissions and security software alerts. Error ";
            message += std::to_wstring(result);
        }
        MessageBoxW(nullptr, message.c_str(), L"Slime Diagnostics", MB_OK | MB_ICONWARNING);
    }
    LocalFree(args);
    return static_cast<int>(result);
}
