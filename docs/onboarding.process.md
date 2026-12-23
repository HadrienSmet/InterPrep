```mermaid
---
config:
  theme: mc
---
flowchart TD
    C["Auth"] --> n1["Workspace?"]
    n1 --> n2["Yes"] & n3["No"]
    D["Auth modal (/:locale/auth)"] --> n4["Sign In"] & n5["Sign Up"] & n21["Recovery (recovery key)"]
    n4 --> C
    n5 --> C
    n21 --> C
    n2 --> n6["Access to Workspace"]
    n7["Refresh token cookie (POST /auth/refresh on start)"] --> n8["Yes"] & n9["No"]
    n8 --> n10["Is valid?"]
    n10 --> n11["Yes"] & n12["No"]
    n11 --> n18["New access token (memory only), session locked"]
    n18 --> C
    n12 --> D
    n9 --> D
    n3 --> n20["Workspace creation"]
    n20 --> n6
    C@{ shape: rounded}
    n1@{ shape: rounded}
    n2@{ shape: rounded}
    n3@{ shape: rounded}
    D@{ shape: rounded}
    n4@{ shape: rounded}
    n5@{ shape: rounded}
    n6@{ shape: rounded}
    n7@{ shape: rounded}
    n8@{ shape: rounded}
    n9@{ shape: rounded}
    n10@{ shape: rounded}
    n11@{ shape: rounded}
    n12@{ shape: rounded}
    n18@{ shape: rounded}
    n20@{ shape: rounded}
```
